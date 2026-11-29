/**
 * After Queue statusLine badge: surfaces active/pending queued tasks from PLUGIN_DATA.
 */
import fs from 'node:fs'
import path from 'node:path'

import { COLORS, style } from '../ansi.mjs'
import { cwdKey, safeSessionId } from '../paths.mjs'

function readJson (filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

function loadQueue (pluginDataDir, payload) {
  const base = path.join(pluginDataDir, 'after')
  let convId = payload?.conversation_id || payload?.session_id
  if (!convId && payload?.cwd) {
    convId = readJson(path.join(base, 'by-cwd', `${cwdKey(payload.cwd)}.json`))?.conversationId
  }
  if (!convId) return null
  return readJson(path.join(base, 'queues', `${safeSessionId(convId)}.json`))
}

/**
 * @param {object} payload
 * @param {{ pluginDataDir: string, noColor: boolean }} ctx
 */
export function renderAfterBadge (payload, ctx) {
  const q = loadQueue(ctx.pluginDataDir, payload)
  if (!q) return ''
  const pending = Array.isArray(q.pending) ? q.pending.length : 0
  if (!q.active && pending === 0) return ''

  const opt = { noColor: ctx.noColor }
  if (q.paused) return style(`after ⏸ (${pending})`, COLORS.yellow, opt)
  if (q.active) {
    const tail = pending > 0 ? ` +${pending}` : ''
    return style(`after ▶${tail}`, COLORS.green, opt)
  }
  return style(`after +${pending}`, COLORS.cyan, opt)
}
