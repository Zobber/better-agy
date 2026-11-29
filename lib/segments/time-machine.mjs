/**
 * Time Machine statusLine badge: displays snapshot count for the active repo/session.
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

/**
 * @param {object} payload
 * @param {{ pluginDataDir: string, noColor: boolean }} ctx
 */
export function renderTimeMachineBadge (payload, ctx) {
  const base = path.join(ctx.pluginDataDir, 'time-machine')
  let convId = payload?.conversation_id || payload?.session_id
  if (!convId && payload?.cwd) {
    convId = readJson(path.join(base, 'by-cwd', `${cwdKey(payload.cwd)}.json`))?.conversationId
  }
  if (!convId) return ''

  const session = readJson(path.join(base, 'sessions', `${safeSessionId(convId)}.json`))
  const count = Array.isArray(session?.states) ? session.states.length : 0
  if (count === 0) return ''

  return style(`⏱ ${count}`, COLORS.magenta, { noColor: ctx.noColor })
}
