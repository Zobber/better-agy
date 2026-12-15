/**
 * Updater statusLine badge: stays silent when up to date, shows a subtle notice when
 * a new version is available or when a background auto-update finished and awaits restart.
 */
import fs from 'node:fs'
import path from 'node:path'

import { COLORS, style } from '../ansi.mjs'
import { compareSemver } from '../updater.mjs'

const RESTART_NOTICE_MS = 15 * 60 * 1000 // Show restart hint for 15 minutes after background update.

/**
 * @param {object} _payload
 * @param {{ betterAgyDir?: string, noColor: boolean, now?: number }} ctx
 */
export function renderUpdaterBadge (_payload, ctx) {
  if (!ctx?.betterAgyDir) return ''
  let state
  try {
    state = JSON.parse(fs.readFileSync(path.join(ctx.betterAgyDir, 'update-state.json'), 'utf8'))
  } catch {
    return ''
  }

  const opt = { noColor: ctx.noColor }
  const now = ctx.now ?? Date.now()
  const ppid = ctx.ppid ?? process.ppid

  if (state?.restartRequired && state.installedVersion && typeof state.lastUpdatedAt === 'number') {
    const stillSameProcess = typeof state.updatedFromPpid === 'number' ? state.updatedFromPpid === ppid : true
    if (stillSameProcess && now - state.lastUpdatedAt <= RESTART_NOTICE_MS) {
      return style(`↻ v${state.installedVersion} (restart agy)`, COLORS.green, opt)
    }
  }

  if (
    typeof state?.latestVersion === 'string' &&
    typeof state?.installedVersion === 'string' &&
    state.installedVersion !== '0.0.0' &&
    compareSemver(state.latestVersion, state.installedVersion) > 0
  ) {
    return style(`↑ v${state.latestVersion}`, COLORS.yellow, opt)
  }

  return ''
}
