/**
 * Narrator statusLine badge: shows an unobtrusive speaker glyph while voice narration is on.
 */
import fs from 'node:fs'
import path from 'node:path'

import { COLORS, style } from '../ansi.mjs'

/**
 * @param {object} _payload
 * @param {{ pluginDataDir: string, noColor: boolean }} ctx
 */
export function renderNarratorBadge (_payload, ctx) {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(ctx.pluginDataDir, 'narrator', 'config.json'), 'utf8'))
    if (cfg?.enabled !== true) return ''
    return style('🔊 narrator', COLORS.cyan, { noColor: ctx.noColor })
  } catch {
    return ''
  }
}
