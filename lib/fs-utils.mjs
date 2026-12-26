/**
 * Shared atomic filesystem, lockfile, safe JSON, and entrypoint helpers for lib/ and bin/.
 * Zero dependencies; enforces 0600 file / 0700 directory permissions and symlink safety.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/** Return false for prototype-polluting object keys. */
export function isSafeKey (key) {
  return typeof key === 'string' && key.length > 0 && !UNSAFE_KEYS.has(key)
}

/** Read and parse JSON without throwing; returns fallback on missing or invalid JSON. */
export function readJsonSafe (filePath, fallback = null) {
  try {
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
    fs.chmodSync(filePath, 0o600)
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }) } catch {}
    throw err
  }
}

function isInsideDir (rootDir, targetPath) {
  const rel = path.relative(rootDir, targetPath)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

/**
 * Atomically sync runtime `.mjs` files from `src` into `dest` via temp+rename.
 * Rejects symlinks, verifies optional `rootDir` confinement, and removes stale `.mjs` files
 * without ever overwriting user state (`*.json`, `*.lock`).
 */
export function copyDirRecursiveAtomic (src, dest, options = {}) {
  const allowedExts = options.allowedExts ?? ['.mjs']
  const realRoot = options.rootDir ? fs.realpathSync(options.rootDir) : null
  const realSrc = fs.realpathSync(src)
  if (realRoot && !isInsideDir(realRoot, realSrc)) {
    throw new Error(`Refused directory outside root: ${src}`)
  }

  fs.mkdirSync(dest, { recursive: true, mode: 0o700 })
  const srcEntries = fs.readdirSync(realSrc, { withFileTypes: true })
  const expectedFiles = new Set()

  for (const entry of srcEntries) {
    if (entry.isSymbolicLink()) {
      throw new Error(`Refused symlink in runtime lib: ${entry.name}`)
    }
    const s = path.join(realSrc, entry.name)
    const d = path.join(dest, entry.name)
    if (entry.isDirectory()) {
      copyDirRecursiveAtomic(s, d, { allowedExts, rootDir: realRoot ?? realSrc })
      continue
    }
    if (!entry.isFile()) continue
    if (allowedExts.length > 0 && !allowedExts.some(ext => entry.name.endsWith(ext))) continue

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

  for (const entry of fs.readdirSync(dest, { withFileTypes: true })) {
    if (!expectedFiles.has(entry.name) && entry.isFile() && entry.name.endsWith('.mjs')) {
      try { fs.rmSync(path.join(dest, entry.name), { force: true }) } catch {}
    }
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
 * Stale locks are reclaimed via atomic rename so concurrent callers never unlink each other's lock.
 */
export function acquireLockToken (filePath, ttlMs, now = Date.now()) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 })
  const token = `${process.pid}:${crypto.randomBytes(8).toString('hex')}`
  for (let attempt = 0; attempt < 2; attempt++) {
    let fd = null
    try {
      fd = fs.openSync(filePath, 'wx', 0o600)
      fs.writeSync(fd, `${token}\n`)
      return token
    } catch (err) {
      if (err?.code !== 'EEXIST') return null
      if (attempt === 0 && !isLockActive(filePath, ttlMs, now)) {
        const reclaim = `${filePath}.reclaim.${process.pid}.${crypto.randomBytes(4).toString('hex')}`
        try {
          fs.renameSync(filePath, reclaim)
          try { fs.rmSync(reclaim, { force: true }) } catch {}
        } catch {
          // Another process reclaimed the stale lock first; retry once to observe its active lock.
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

/** Release a lockfile, optionally verifying ownership token so overrunning workers never delete another lock. */
export function releaseLockToken (filePath, expectedToken = null) {
  try {
    if (expectedToken) {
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
