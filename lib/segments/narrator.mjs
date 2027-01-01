/**
 * Narrator statusLine badge: shows an unobtrusive speaker glyph while voice narration is on.
 */
import path from 'node:path'

import { COLORS, style } from '../ansi.mjs'
import { readPlainObjectSafe } from '../fs-utils.mjs'

/**
 * @param {object} _payload
 * @param {{ pluginDataDir: string, noColor: boolean }} ctx
 */
export function renderNarratorBadge (_payload, ctx) {
  const cfg = readPlainObjectSafe(path.join(ctx.pluginDataDir, 'narrator', 'config.json'), null)
  if (cfg?.enabled !== true) return ''
  return style('🔊 narrator', COLORS.cyan, { noColor: ctx.noColor })
}
