/**
 * Per-session and per-working-directory JSON state store for Time Machine.
 * Indexes sessions by sha256(repoRootOrCwd) and guards concurrent mutations with an atomic lock.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const LOCK_TTL_MS = 15_000
const WIN_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

export function defaultDataDir () {
  return process.env.PLUGIN_DATA || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'plugin_data', 'time-machine')
}

export function cwdKey (dir) {
  let resolved = path.resolve(dir || '.')
  try { resolved = fs.realpathSync(resolved) } catch {}
  return crypto.createHash('sha256').update(process.platform === 'win32' ? resolved.toLowerCase() : resolved).digest('hex').slice(0, 16)
}

function readJson (filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

function writeJsonAtomic (filePath, data) {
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

export function safeSessionId (sessionId) {
  let cleaned = String(sessionId || 'default').replace(/[^A-Za-z0-9._-]/g, '_')
  if (/^\.+$/.test(cleaned) || WIN_RESERVED_RE.test(cleaned)) cleaned = `_${cleaned}`
  if (cleaned.length > 128) {
    const hash = crypto.createHash('sha256').update(cleaned).digest('hex').slice(0, 12)
    cleaned = `${cleaned.slice(0, 115)}_${hash}`
  }
  return cleaned
}

function sleepSync (ms) {
  const arr = new Int32Array(new SharedArrayBuffer(4))
  Atomics.wait(arr, 0, 0, ms)
}

/** Run `fn` while holding an exclusive per-session lockfile (fails closed on contention). */
export function withSessionLock (dataDir, sessionId, fn) {
  const lockFile = path.join(dataDir, 'sessions', `${safeSessionId(sessionId)}.lock`)
  fs.mkdirSync(path.dirname(lockFile), { recursive: true, mode: 0o700 })
  const token = `${process.pid}:${crypto.randomBytes(6).toString('hex')}`
  let acquired = false

  const reclaimGuard = `${lockFile}.reclaiming`
  for (let attempt = 0; attempt < 100; attempt++) {
    let fd = null
    try {
      fd = fs.openSync(lockFile, 'wx', 0o600)
      fs.writeSync(fd, `${token}\n`)
      acquired = true
      break
    } catch (err) {
      if (err?.code !== 'EEXIST') break
      try {
        const stat = fs.lstatSync(lockFile)
        if (!stat.isFile()) break
        if (Date.now() - stat.mtimeMs >= LOCK_TTL_MS) {
          let guardFd = null
          try {
            guardFd = fs.openSync(reclaimGuard, 'wx', 0o600)
            const stat2 = fs.lstatSync(lockFile)
            if (stat2.isFile() && Date.now() - stat2.mtimeMs >= LOCK_TTL_MS) {
              const reclaim = `${lockFile}.reclaim.${process.pid}.${crypto.randomBytes(4).toString('hex')}`
              fs.renameSync(lockFile, reclaim)
              try { fs.rmSync(reclaim, { force: true }) } catch {}
            }
          } catch (gErr) {
            if (gErr?.code === 'EEXIST') {
              try {
                const gs = fs.lstatSync(reclaimGuard)
                if (Date.now() - gs.mtimeMs >= LOCK_TTL_MS) fs.rmSync(reclaimGuard, { force: true })
              } catch {}
            }
          } finally {
            if (guardFd !== null) {
              try { fs.closeSync(guardFd) } catch {}
              try { fs.rmSync(reclaimGuard, { force: true }) } catch {}
            }
          }
          continue
        }
      } catch {}
      sleepSync(50)
    } finally {
      if (fd !== null) {
        try { fs.closeSync(fd) } catch {}
      }
    }
  }

  if (!acquired) {
    throw new Error(`Timed out waiting for Time Machine session lock (${safeSessionId(sessionId)}).`)
  }

  try {
    return fn()
  } finally {
    try {
      if (fs.readFileSync(lockFile, 'utf8').trim() === token) {
        fs.rmSync(lockFile, { force: true })
      }
    } catch {}
  }
}

export function loadSession (dataDir, sessionId) {
  const safe = safeSessionId(sessionId)
  const data = readJson(path.join(dataDir, 'sessions', `${safe}.json`))
  if (data && typeof data === 'object' && !Array.isArray(data) && Array.isArray(data.states)) return data
  return {
    sessionId,
    repoRoot: null,
    cursor: null,
    prevCursor: null,
    turnDirty: false,
    states: []
  }
}

export function saveSession (dataDir, session) {
  const safe = safeSessionId(session.sessionId)
  writeJsonAtomic(path.join(dataDir, 'sessions', `${safe}.json`), session)
  if (session.repoRoot) {
    const idx = { conversationId: session.sessionId, repoRoot: session.repoRoot, updatedAt: Date.now() }
    writeJsonAtomic(path.join(dataDir, 'by-cwd', `${cwdKey(session.repoRoot)}.json`), idx)
  }
}

export function recordCwdLink (dataDir, dir, sessionId) {
  if (!dir || !sessionId) return
  writeJsonAtomic(path.join(dataDir, 'by-cwd', `${cwdKey(dir)}.json`), {
    conversationId: sessionId,
    cwd: path.resolve(dir),
    updatedAt: Date.now()
  })
}

export function resolveSessionId (dataDir, cwd, explicitId) {
  if (explicitId) return explicitId
  const byDir = readJson(path.join(dataDir, 'by-cwd', `${cwdKey(cwd)}.json`))
  return byDir?.conversationId || null
}

/** Reconcile every persisted session belonging to `repoTop` against currently live git snapshot IDs. */
export function reconcileRepoSessions (dataDir, repoTop, getLiveIds) {
  const sessionsDir = path.join(dataDir, 'sessions')
  let entries = []
  try {
    entries = fs.readdirSync(sessionsDir, { withFileTypes: true })
  } catch {
    return
  }
  const normalizeRoot = p => {
    const abs = path.resolve(p)
    try { return fs.realpathSync(abs) } catch { return abs }
  }
  const normalizedTop = normalizeRoot(repoTop)
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    const filePath = path.join(sessionsDir, entry.name)
    const preview = readJson(filePath)
    if (!preview || typeof preview !== 'object' || !Array.isArray(preview.states)) continue
    if (!preview.repoRoot || normalizeRoot(preview.repoRoot) !== normalizedTop) continue

    try {
      withSessionLock(dataDir, preview.sessionId, () => {
        const session = readJson(filePath)
        if (!session || typeof session !== 'object' || !Array.isArray(session.states)) return
        if (!session.repoRoot || normalizeRoot(session.repoRoot) !== normalizedTop) return
        const liveIds = getLiveIds(session.sessionId)
        const kept = session.states.filter(s => liveIds.has(s.id))
        if (kept.length !== session.states.length) {
          session.states = kept
          if (!liveIds.has(session.cursor)) session.cursor = kept.at(-1)?.id ?? null
          if (!liveIds.has(session.prevCursor)) session.prevCursor = null
          writeJsonAtomic(filePath, session)
        }
      })
    } catch {
      // Skip locked sessions during prune so active hooks are never clobbered.
    }
  }
}
