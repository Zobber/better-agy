/**
 * Context Meter statusLine segment: color-coded context window bar.
 * Gray below warnAt (50%), yellow + /compact up to dangerAt (75%), red + /new above.
 */
import fs from 'node:fs'
import path from 'node:path'

import { COLORS, progressBar, style } from '../ansi.mjs'

function readConfig (pluginDataDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(pluginDataDir, 'context-meter', 'config.json'), 'utf8'))
  } catch {
    return {}
  }
}

/**
 * @param {object} payload - agy-cli snake_case statusLine payload
 * @param {{ pluginDataDir: string, noColor: boolean }} ctx
 * @returns {string}
 */
export function renderContextMeter (payload, ctx) {
  const pct = payload?.context_window?.used_percentage
  if (typeof pct !== 'number' || !Number.isFinite(pct)) return ''

  const cfg = readConfig(ctx.pluginDataDir)
  const warnAt = typeof cfg.warnAt === 'number' ? cfg.warnAt : 50
  const dangerAt = typeof cfg.dangerAt === 'number' ? cfg.dangerAt : 75
  const rounded = Math.max(0, Math.min(100, Math.round(pct)))
  const bar = progressBar(rounded / 100, 10)

  if (rounded >= dangerAt) {
    return style(`${bar} ${rounded}% · /new`, COLORS.red, COLORS.bold, { noColor: ctx.noColor })
  }
  if (rounded >= warnAt) {
    return style(`${bar} ${rounded}% · /compact`, COLORS.yellow, { noColor: ctx.noColor })
  }
  return style(`${bar} ${rounded}%`, COLORS.gray, { noColor: ctx.noColor })
}
