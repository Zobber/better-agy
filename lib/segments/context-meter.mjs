/**
 * Context Meter statusLine segment: color-coded session context window bar.
 * Labeled `ctx` so it is never confused with subscription quota:
 * cyan below warnAt (50%), yellow + /compact up to dangerAt (75%), red + /new above.
 */
import path from 'node:path'

import { COLORS, progressBar, style } from '../ansi.mjs'
import { readPlainObjectSafe } from '../fs-utils.mjs'

/**
 * @param {object} payload - agy-cli snake_case statusLine payload
 * @param {{ pluginDataDir: string, noColor: boolean }} ctx
 * @returns {string}
 */
export function renderContextMeter (payload, ctx) {
  const pct = payload?.context_window?.used_percentage
  if (typeof pct !== 'number' || !Number.isFinite(pct)) return ''

  const cfg = readPlainObjectSafe(path.join(ctx.pluginDataDir, 'context-meter', 'config.json'), {})
  const rawWarn = typeof cfg.warnAt === 'number' && Number.isFinite(cfg.warnAt) && cfg.warnAt >= 1 && cfg.warnAt <= 100
    ? Math.round(cfg.warnAt)
    : 50
  const rawDanger = typeof cfg.dangerAt === 'number' && Number.isFinite(cfg.dangerAt) && cfg.dangerAt >= 1 && cfg.dangerAt <= 100
    ? Math.round(cfg.dangerAt)
    : 75
  const warnAt = rawWarn < rawDanger ? rawWarn : 50
  const dangerAt = rawWarn < rawDanger ? rawDanger : 75
  const rounded = Math.max(0, Math.min(100, Math.round(pct)))
  const bar = progressBar(rounded / 100, 10)
  const opt = { noColor: ctx.noColor }
  const label = style('ctx', COLORS.dim, opt)

  if (rounded >= dangerAt) {
    return `${label} ${style(`${bar} ${rounded}% · /new`, COLORS.red, COLORS.bold, opt)}`
  }
  if (rounded >= warnAt) {
    return `${label} ${style(`${bar} ${rounded}% · /compact`, COLORS.yellow, opt)}`
  }
  return `${label} ${style(`${bar} ${rounded}%`, COLORS.cyan, opt)}`
}
