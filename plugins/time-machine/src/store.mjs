/**
 * Per-session and per-working-directory JSON state store for Time Machine.
 * Indexes active sessions by sha256(repoRootOrCwd) so concurrent agy tabs never collide.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export function defaultDataDir () {
  return process.env.PLUGIN_DATA || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'plugin_data', 'time-machine')
}

export function cwdKey (dir) {
  return crypto.createHash('sha256').update(path.resolve(dir || '.')).digest('hex').slice(0, 16)
}

function readJson (filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

function writeJsonAtomic (filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp.${process.pid}`
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`)
  fs.renameSync(tmp, filePath)
}

function safeSessionId (sessionId) {
  const cleaned = String(sessionId || 'default').replace(/[^A-Za-z0-9._-]/g, '_')
  return /^\.+$/.test(cleaned) ? '_' : cleaned
}

export function loadSession (dataDir, sessionId) {
  const safe = safeSessionId(sessionId)
  return readJson(path.join(dataDir, 'sessions', `${safe}.json`)) || {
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
