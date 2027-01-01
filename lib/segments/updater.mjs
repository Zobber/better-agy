/**
 * Updater statusLine badge: stays silent when up to date, shows a subtle notice when
 * a new version is available or when a background auto-update finished and awaits restart.
 */
import path from 'node:path'

import { COLORS, style } from '../ansi.mjs'
import { PLUGIN_NAME_RE, readPlainObjectSafe } from '../fs-utils.mjs'
import { compareSemver, normalizeSemver } from '../updater.mjs'

const RESTART_NOTICE_MS = 15 * 60 * 1000

/**
 * @param {object} _payload
 * @param {{ betterAgyDir?: string, noColor: boolean, now?: number, ppid?: number, updateState?: object }} ctx
 */
export function renderUpdaterBadge (_payload, ctx) {
  if (!ctx?.betterAgyDir) return ''
  const state = ctx.updateState ?? readPlainObjectSafe(path.join(ctx.betterAgyDir, 'update-state.json'), null)
  if (!state) return ''

  const opt = { noColor: ctx.noColor }
  const now = ctx.now ?? Date.now()
  const ppid = ctx.ppid ?? process.ppid
  const installedVersion = normalizeSemver(state.installedVersion)
  const latestVersion = normalizeSemver(state.latestVersion)

  if (state.restartRequired && installedVersion && typeof state.lastUpdatedAt === 'number') {
    // Keep the restart notice alive for the lifetime of the agy process that ran the update;
    // fall back to the 15m TTL only when updatedFromPpid was not recorded (e.g. manual CLI update).
    const hasPpid = typeof state.updatedFromPpid === 'number'
    const shouldShow = hasPpid
      ? state.updatedFromPpid === ppid
      : now - state.lastUpdatedAt <= RESTART_NOTICE_MS
    if (shouldShow) {
      return style(`↻ v${installedVersion} (restart agy)`, COLORS.green, opt)
    }
  }

  if (
    latestVersion &&
    installedVersion &&
    installedVersion !== '0.0.0' &&
    compareSemver(latestVersion, installedVersion) > 0
  ) {
    return style(`↑ v${latestVersion}`, COLORS.yellow, opt)
  }

  const outdated = Array.isArray(state.outdatedPlugins)
    ? state.outdatedPlugins.filter(p => typeof p === 'string' && PLUGIN_NAME_RE.test(p))
    : []
  if (outdated.length > 0) {
    const label = outdated.length === 1 ? '1 plugin' : `${outdated.length} plugins`
    return style(`↑ ${label}`, COLORS.yellow, opt)
  }

  return ''
}
