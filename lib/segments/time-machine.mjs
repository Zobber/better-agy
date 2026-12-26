/**
 * Time Machine statusLine badge: displays snapshot count for the active repo/session.
 */
import path from 'node:path'

import { COLORS, style } from '../ansi.mjs'
import { readPlainObjectSafe } from '../fs-utils.mjs'
import { cwdKey, safeSessionId } from '../paths.mjs'

/**
 * @param {object} payload
 * @param {{ pluginDataDir: string, noColor: boolean }} ctx
 */
export function renderTimeMachineBadge (payload, ctx) {
  const base = path.join(ctx.pluginDataDir, 'time-machine')
  let convId = payload?.conversation_id || payload?.session_id
  const dir = payload?.workspace?.project_dir || payload?.cwd
  if (!convId && dir) {
    convId = readPlainObjectSafe(path.join(base, 'by-cwd', `${cwdKey(dir)}.json`), null)?.conversationId
  }
  if (!convId) return ''

  const session = readPlainObjectSafe(path.join(base, 'sessions', `${safeSessionId(convId)}.json`), null)
  const count = Array.isArray(session?.states) ? session.states.length : 0
  if (count === 0) return ''

  return style(`⏱ ${count}`, COLORS.magenta, { noColor: ctx.noColor })
}
