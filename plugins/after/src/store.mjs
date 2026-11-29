/**
 * Persistent queue state store keyed by conversationId and indexed by sha256(cwd).
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createState } from './queue.mjs'

export function defaultDataDir () {
  return process.env.PLUGIN_DATA || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'plugin_data', 'after')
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

export function loadQueue (dataDir, sessionId) {
  const safe = safeSessionId(sessionId)
  return readJson(path.join(dataDir, 'queues', `${safe}.json`)) || createState(sessionId)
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
