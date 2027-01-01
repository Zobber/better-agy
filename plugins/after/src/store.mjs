/**
 * Persistent queue state store keyed by conversationId and indexed by sha256(cwd).
 * Uses atomic O_EXCL writes (0600) and a per-session lockfile to prevent concurrent lost updates.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createState } from './queue.mjs'

const LOCK_TTL_MS = 10_000
const WIN_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

export function defaultDataDir () {
  return process.env.PLUGIN_DATA || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'plugin_data', 'after')
}

function cwdKey (dir) {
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

function safeSessionId (sessionId) {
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
export function withQueueLock (dataDir, sessionId, fn) {
  const lockFile = path.join(dataDir, 'queues', `${safeSessionId(sessionId)}.lock`)
  fs.mkdirSync(path.dirname(lockFile), { recursive: true, mode: 0o700 })
  const token = `${process.pid}:${crypto.randomBytes(6).toString('hex')}`
  let acquired = false

  const reclaimGuard = `${lockFile}.reclaiming`
  for (let attempt = 0; attempt < 30; attempt++) {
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
      sleepSync(40)
    } finally {
      if (fd !== null) {
        try { fs.closeSync(fd) } catch {}
      }
    }
  }

  if (!acquired) {
    throw new Error(`Timed out waiting for after queue lock (${safeSessionId(sessionId)}).`)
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

export function loadQueue (dataDir, sessionId) {
  const safe = safeSessionId(sessionId)
  const data = readJson(path.join(dataDir, 'queues', `${safe}.json`))
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.pending)) {
    return createState(sessionId)
  }
  const isTask = t => t && typeof t === 'object' && typeof t.text === 'string' && Number.isInteger(t.id) && t.id > 0
  const pending = data.pending.filter(isTask)
  const active = isTask(data.active) ? data.active : null
  const activeId = Number(active?.id) || 0
  const history = Array.isArray(data.history)
    ? data.history
        .filter(snap => snap && typeof snap === 'object' && Array.isArray(snap.pending))
        .slice(-20)
        .map(snap => ({
          nextId: Number.isInteger(Number(snap.nextId)) ? Number(snap.nextId) : 1,
          paused: Boolean(snap.paused),
          pending: snap.pending.filter(t => isTask(t) && t.id !== activeId)
        }))
    : []
  const maxExisting = [...pending, ...history.flatMap(s => s.pending)]
    .reduce((m, t) => Math.max(m, Number(t.id) || 0), activeId)
  const rawNext = Number(data.nextId)
  return {
    sessionId: typeof data.sessionId === 'string' && data.sessionId ? data.sessionId : sessionId,
    nextId: Number.isInteger(rawNext) && rawNext > maxExisting ? rawNext : maxExisting + 1,
    paused: Boolean(data.paused),
    capReached: Boolean(data.capReached),
    active,
    pending,
    consecutiveRuns: Number.isInteger(data.consecutiveRuns) && data.consecutiveRuns >= 0 ? data.consecutiveRuns : 0,
    history
  }
}

export function saveQueue (dataDir, state, cwd) {
  const safe = safeSessionId(state.sessionId)
  writeJsonAtomic(path.join(dataDir, 'queues', `${safe}.json`), state)
  if (cwd) recordCwdLink(dataDir, cwd, state.sessionId)
}

export function recordCwdLink (dataDir, cwd, sessionId) {
  if (!cwd || !sessionId) return
  writeJsonAtomic(path.join(dataDir, 'by-cwd', `${cwdKey(cwd)}.json`), {
    conversationId: sessionId,
    cwd: path.resolve(cwd),
    updatedAt: Date.now()
  })
}

export function resolveSessionId (dataDir, cwd, explicitId) {
  if (explicitId) return explicitId
  return readJson(path.join(dataDir, 'by-cwd', `${cwdKey(cwd)}.json`))?.conversationId || null
}
