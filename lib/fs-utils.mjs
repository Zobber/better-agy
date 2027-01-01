/**
 * Shared atomic filesystem, lockfile, safe JSON, and entrypoint helpers for lib/ and bin/.
 * Zero dependencies; enforces 0600 file / 0700 directory permissions and symlink safety.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const MAX_JSON_BYTES = 2 * 1024 * 1024
const RECLAIM_LOCK_TTL_MS = 30_000
const CTRL_AND_BIDI_RE = /[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g

export const PLUGIN_NAME_RE = /^[a-z0-9][a-z0-9-]*$/
export const RUNTIME_ENTRYPOINTS = Object.freeze(['statusline.mjs', 'title.mjs', 'updater.mjs', 'quota-refresh.mjs'])

/** Return false for prototype-polluting object keys. */
export function isSafeKey (key) {
  return typeof key === 'string' && key.length > 0 && !UNSAFE_KEYS.has(key)
}

/** Strip C0/C1 control characters and Unicode bidi/line-separator overrides. */
export function stripCtrl (text) {
  return String(text ?? '').replace(CTRL_AND_BIDI_RE, '')
}

/** Read stdin synchronously up to `maxBytes`, retrying briefly on non-blocking EAGAIN. */
export function readStdinBounded (maxBytes = 1024 * 1024) {
  const chunks = []
  let total = 0
  let eagainRetries = 0
  const buf = Buffer.allocUnsafe(64 * 1024)
  const sleepArr = new Int32Array(new SharedArrayBuffer(4))
  while (total < maxBytes) {
    let n
    try {
      n = fs.readSync(0, buf, 0, Math.min(buf.length, maxBytes - total), null)
      eagainRetries = 0
    } catch (err) {
      if (err?.code === 'EAGAIN' && eagainRetries < 20) {
        eagainRetries++
        Atomics.wait(sleepArr, 0, 0, 5)
        continue
      }
      break
    }
    if (n <= 0) break
    chunks.push(Buffer.from(buf.subarray(0, n)))
    total += n
  }
  return Buffer.concat(chunks).toString('utf8').trim()
}

/** Read and parse JSON without throwing; returns fallback on missing, oversized, or invalid JSON. */
export function readJsonSafe (filePath, fallback = null) {
  try {
    const stat = fs.statSync(filePath)
    if (!stat.isFile() || stat.size > MAX_JSON_BYTES) return fallback
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return fallback
  }
}

/** Read a plain JSON object without throwing; returns fallback on null, arrays, or primitives. */
export function readPlainObjectSafe (filePath, fallback = {}) {
  const parsed = readJsonSafe(filePath, null)
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : fallback
}

/** Atomically write JSON via O_EXCL (`wx`) temp file with mode 0600 and 0700 parent dirs. */
export function writeJsonAtomic (filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 })
  const tmp = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
    fs.renameSync(tmp, filePath)
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }) } catch {}
    throw err
  }
}

export function isInsideDir (rootDir, targetPath) {
  const rel = path.relative(rootDir, targetPath)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

/**
 * Atomically sync runtime `.mjs` files from `src` into `dest` via temp+rename.
 * Rejects symlinks in both `src` and `dest`, copies leaf modules before entrypoints,
 * and removes stale `.mjs` files last without ever overwriting user state (`*.json`, `*.lock`).
 */
export function copyDirRecursiveAtomic (src, dest, options = {}) {
  const allowedExts = options.allowedExts ?? ['.mjs']
  const realRoot = options.rootDir ? fs.realpathSync(options.rootDir) : null
  const realSrc = fs.realpathSync(src)
  if (realRoot && !isInsideDir(realRoot, realSrc)) {
    throw new Error(`Refused directory outside root: ${src}`)
  }

  try {
    const destStat = fs.lstatSync(dest)
    if (destStat.isSymbolicLink() || !destStat.isDirectory()) {
      throw new Error(`Refused non-directory or symlink destination: ${dest}`)
    }
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err
  }

  fs.mkdirSync(dest, { recursive: true, mode: 0o700 })
  const srcEntries = fs.readdirSync(realSrc, { withFileTypes: true })
  const expectedFiles = new Set()
  const entrypointSet = new Set(RUNTIME_ENTRYPOINTS)
  const deferredFiles = []

  const copyFileAtomic = (entry) => {
    const s = path.join(realSrc, entry.name)
    const d = path.join(dest, entry.name)
    expectedFiles.add(entry.name)
    const tmp = `${d}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`
    try {
      const content = fs.readFileSync(s)
      fs.writeFileSync(tmp, content, { flag: 'wx', mode: 0o644 })
      fs.renameSync(tmp, d)
    } catch (err) {
      try { fs.rmSync(tmp, { force: true }) } catch {}
      throw err
    }
  }

  for (const entry of srcEntries) {
    if (entry.isSymbolicLink()) {
      throw new Error(`Refused symlink in runtime lib: ${entry.name}`)
    }
    if (entry.isDirectory()) {
      copyDirRecursiveAtomic(path.join(realSrc, entry.name), path.join(dest, entry.name), {
        allowedExts,
        rootDir: realRoot ?? realSrc
      })
      continue
    }
    if (!entry.isFile()) continue
    if (allowedExts.length > 0 && !allowedExts.some(ext => entry.name.endsWith(ext))) continue
    if (entrypointSet.has(entry.name)) {
      deferredFiles.push(entry)
    } else {
      copyFileAtomic(entry)
    }
  }

  for (const entry of deferredFiles) {
    copyFileAtomic(entry)
  }

  for (const entry of fs.readdirSync(dest, { withFileTypes: true })) {
    if (!expectedFiles.has(entry.name) && entry.isFile() && entry.name.endsWith('.mjs')) {
      try { fs.rmSync(path.join(dest, entry.name), { force: true }) } catch {}
    }
  }
}

/** Sync runtime `.mjs` library and mark executable entrypoints `0755`. */
export function syncRuntimeLibDir (src, dest, rootDir) {
  copyDirRecursiveAtomic(src, dest, { allowedExts: ['.mjs'], rootDir })
  for (const binName of RUNTIME_ENTRYPOINTS) {
    const p = path.join(dest, binName)
    if (fs.existsSync(p)) fs.chmodSync(p, 0o755)
  }
}

/** Return true if a lockfile exists and is strictly younger than `ttlMs`. */
export function isLockActive (filePath, ttlMs, now = Date.now()) {
  try {
    const stat = fs.statSync(filePath)
    return stat.mtimeMs <= now ? now - stat.mtimeMs < ttlMs : true
  } catch {
    return false
  }
}

/**
 * Atomically acquire an exclusive lockfile via O_EXCL (`wx`) and return an ownership token.
 * Stale-lock reclamation is serialized via a short-lived reclaim mutex so concurrent callers
 * can never rename away a freshly acquired active lock.
 */
export function acquireLockToken (filePath, ttlMs, now = Date.now()) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 })
  const token = `${process.pid}:${crypto.randomBytes(8).toString('hex')}`
  const reclaimGuard = `${filePath}.reclaiming`
  for (let attempt = 0; attempt < 2; attempt++) {
    let fd = null
    try {
      fd = fs.openSync(filePath, 'wx', 0o600)
      fs.writeSync(fd, `${token}\n`)
      return token
    } catch (err) {
      if (err?.code !== 'EEXIST') return null
      if (attempt === 0 && !isLockActive(filePath, ttlMs, now)) {
        let guardFd = null
        try {
          // Only one contender may reclaim a stale lock at a time.
          try {
            guardFd = fs.openSync(reclaimGuard, 'wx', 0o600)
          } catch (gErr) {
            if (gErr?.code === 'EEXIST' && !isLockActive(reclaimGuard, RECLAIM_LOCK_TTL_MS, now)) {
              try { fs.rmSync(reclaimGuard, { force: true }) } catch {}
              guardFd = fs.openSync(reclaimGuard, 'wx', 0o600)
            } else {
              return null
            }
          }
          // Re-verify staleness inside the reclaim mutex before touching filePath.
          if (!isLockActive(filePath, ttlMs, now)) {
            const stat = fs.lstatSync(filePath)
            if (stat.isFile()) {
              const reclaim = `${filePath}.reclaim.${process.pid}.${crypto.randomBytes(4).toString('hex')}`
              fs.renameSync(filePath, reclaim)
              try { fs.rmSync(reclaim, { force: true }) } catch {}
            }
          }
        } catch {
          // Another process reclaimed the stale lock first; retry once to observe its active lock.
        } finally {
          if (guardFd !== null) {
            try { fs.closeSync(guardFd) } catch {}
            try { fs.rmSync(reclaimGuard, { force: true }) } catch {}
          }
        }
        continue
      }
      return null
    } finally {
      if (fd !== null) {
        try { fs.closeSync(fd) } catch {}
      }
    }
  }
  return null
}

/** Release a lockfile, verifying ownership token when provided (empty string token is refused). */
export function releaseLockToken (filePath, expectedToken = null) {
  try {
    if (expectedToken !== null && expectedToken !== undefined) {
      if (typeof expectedToken !== 'string' || !expectedToken) return
      const current = fs.readFileSync(filePath, 'utf8').trim()
      if (current !== expectedToken) return
    }
    fs.rmSync(filePath, { force: true })
  } catch {}
}

/** Fast check for whether the current module is being executed directly (with symlink fallback). */
export function isDirectRun (importMetaUrl) {
  const entry = process.argv[1]
  if (!entry) return false
  const target = fileURLToPath(importMetaUrl)
  if (path.resolve(entry) === target) return true
  try {
    return fs.realpathSync(entry) === fs.realpathSync(target)
  } catch {
    return false
  }
}
