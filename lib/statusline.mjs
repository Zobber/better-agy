#!/usr/bin/env node
/**
 * Composable statusLine engine for agy-cli.
 * Contract: reads snake_case session JSON from stdin, writes ANSI-colored status line to stdout.
 * Always exits 0 even on malformed input so agy-cli never auto-disables the statusLine.
 */
import path from 'node:path'

import { COLORS, style, visibleWidth } from './ansi.mjs'
import { isDirectRun, readPlainObjectSafe, readStdinBounded } from './fs-utils.mjs'
import { resolvePaths } from './paths.mjs'
import { getEnabledPlugins } from './plugins.mjs'
import { scheduleQuotaRefresh } from './quota-refresh.mjs'
import { renderAfterBadge } from './segments/after.mjs'
import { renderContextMeter } from './segments/context-meter.mjs'
import { renderNarratorBadge } from './segments/narrator.mjs'
import { renderSubMeter } from './segments/sub-meter.mjs'
import { renderTimeMachineBadge } from './segments/time-machine.mjs'
import { renderTokenMeter } from './segments/token-meter.mjs'
import { renderUpdaterBadge } from './segments/updater.mjs'
import { loadUpdateState, scheduleBackgroundUpdate } from './updater.mjs'

// Owned segment registry: never dynamically executes workspace plugin JS.
// Subscription quota leads on the left; current session context sits on the right.
const LEFT_SEGMENTS = [
  ['sub-meter', renderSubMeter],
  ['token-meter', renderTokenMeter],
  ['after', renderAfterBadge],
  ['time-machine', renderTimeMachineBadge],
  ['narrator', renderNarratorBadge]
]

const RIGHT_SEGMENTS = [
  ['context-meter', renderContextMeter]
]

// Reserve a small horizontal margin so TUI chrome/padding never wraps right-aligned output.
const RIGHT_ALIGN_MARGIN = 4

function renderGroup (segments, payload, enabled, ctx) {
  const parts = []
  for (const [pluginName, renderFn] of segments) {
    if (!enabled.has(pluginName)) continue
    try {
      const part = renderFn(payload, ctx)
      if (part) parts.push(part)
    } catch {
      // Fail open per segment so one corrupted state file never hides other meters.
    }
  }
  return parts
}

/**
 * Compose all enabled better-agy statusLine segments into a single formatted line.
 * @param {object} payload - agy-cli statusLine stdin JSON
 * @param {{ enabledPlugins?: Set<string>, pluginDataDir?: string, betterAgyDir?: string, env?: NodeJS.ProcessEnv, updateState?: object, quotaCache?: object }} [options]
 * @returns {string}
 */
export function renderStatusLine (payload, options = {}) {
  const env = options.env ?? process.env
  const enabled = options.enabledPlugins ?? getEnabledPlugins({ env })
  const paths = resolvePaths(env)
  const pluginDataDir = options.pluginDataDir ?? paths.pluginDataDir
  const betterAgyDir = options.betterAgyDir ?? paths.betterAgyDir
  const noColor = Boolean(env.NO_COLOR)
  const ctx = {
    pluginDataDir,
    betterAgyDir,
    noColor,
    now: options.now,
    updateState: options.updateState,
    quotaCache: options.quotaCache
  }

  const leftParts = renderGroup(LEFT_SEGMENTS, payload, enabled, ctx)
  try {
    const updateBadge = renderUpdaterBadge(payload, ctx)
    if (updateBadge) leftParts.push(updateBadge)
  } catch {
    // Never let update badge errors affect other statusLine segments.
  }
  const rightParts = renderGroup(RIGHT_SEGMENTS, payload, enabled, ctx)
  if (leftParts.length === 0 && rightParts.length === 0) return ''

  const sep = style(' · ', COLORS.dim, { noColor })
  const left = leftParts.join(sep)
  const right = rightParts.join(sep)
  if (!left) return right
  if (!right) return left

  const width = payload?.terminal_width
  if (typeof width === 'number' && Number.isFinite(width) && width > 0 && width <= 500) {
    const gap = Math.floor(width) - RIGHT_ALIGN_MARGIN - visibleWidth(left) - visibleWidth(right)
    if (gap >= 3) return `${left}${' '.repeat(gap)}${right}`
  }

  return `${left}${sep}${right}`
}

if (isDirectRun(import.meta.url)) {
  try {
    const raw = readStdinBounded()
    if (raw) {
      const payload = JSON.parse(raw)
      let enabledPlugins
      let updateState
      let quotaCache
      try {
        enabledPlugins = getEnabledPlugins()
      } catch {
        enabledPlugins = undefined
      }
      try {
        updateState = loadUpdateState()
        scheduleBackgroundUpdate({ updateState })
      } catch {
        // Background update scheduling is strictly best-effort and must never fail statusLine.
      }
      try {
        if (enabledPlugins?.has('sub-meter')) {
          quotaCache = readPlainObjectSafe(path.join(resolvePaths().pluginDataDir, 'sub-meter', 'quota-cache.json'), null)
          scheduleQuotaRefresh({ quotaCache })
        }
      } catch {
        // Background quota refresh is strictly best-effort and must never fail statusLine.
      }
      const line = renderStatusLine(payload, {
        ...(enabledPlugins ? { enabledPlugins } : {}),
        updateState,
        quotaCache
      })
      if (line) process.stdout.write(`${line}\n`)
    }
  } catch {
    // Silent exit 0 on malformed stdin per agy-cli statusLine contract.
  }
  process.exit(0)
}
