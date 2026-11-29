/**
 * Sub Meter statusLine segment: displays remaining Antigravity quota bar & reset timer.
 * Matches active model bucket first, otherwise picks the lowest-remaining enabled bucket.
 */
import fs from 'node:fs'
import path from 'node:path'

import { COLORS, formatDuration, progressBar, style } from '../ansi.mjs'

function readConfig (pluginDataDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(pluginDataDir, 'sub-meter', 'config.json'), 'utf8'))
  } catch {
    return {}
  }
}

function enabledBuckets (quota) {
  return Object.entries(quota || {}).filter(
    ([, b]) => b && b.disabled !== true && typeof b.remaining_fraction === 'number'
  )
}

function selectBucket (entries, modelId, mode) {
  if (entries.length === 0) return null

  if (mode !== 'lowest' && modelId) {
    // Prefer exact bucket ID match before substring fallback so shorter IDs never shadow exact ones.
    const exact = entries.find(([id]) => id === modelId)
    if (exact) return exact
    const fuzzy = entries.find(([id]) => modelId.includes(id) || id.includes(modelId))
    if (fuzzy) return fuzzy
  }
  // Default to the tightest quota bottleneck so the user sees upcoming limits first.
  const sorted = [...entries].sort((a, b) => a[1].remaining_fraction - b[1].remaining_fraction)
  return sorted[0]
}

function bucketColor (pct) {
  return pct <= 20 ? COLORS.red : pct <= 50 ? COLORS.yellow : COLORS.green
}

/**
 * @param {object} payload - agy-cli snake_case statusLine payload
 * @param {{ pluginDataDir: string, noColor: boolean }} ctx
 * @returns {string}
 */
export function renderSubMeter (payload, ctx) {
  const cfg = readConfig(ctx.pluginDataDir)
  const mode = cfg.mode || 'auto'
  const entries = enabledBuckets(payload?.quota)
  if (entries.length === 0) return ''

  if (mode === 'all' && entries.length > 1) {
    const parts = [...entries]
      .sort((a, b) => a[1].remaining_fraction - b[1].remaining_fraction)
      .map(([id, b]) => {
        const pct = Math.round(Math.max(0, Math.min(1, b.remaining_fraction)) * 100)
        return style(`${id} ${pct}%`, bucketColor(pct), { noColor: ctx.noColor })
      })
    return `${style('quota', COLORS.dim, { noColor: ctx.noColor })} ${parts.join(' · ')}`
  }

  const selected = selectBucket(entries, payload?.model?.id, mode)
  if (!selected) return ''

  const [, bucket] = selected
  const frac = Math.max(0, Math.min(1, bucket.remaining_fraction))
  const pct = Math.round(frac * 100)
  const bar = progressBar(frac, 8)
  const reset = typeof bucket.reset_in_seconds === 'number' && bucket.reset_in_seconds > 0
    ? ` · ${formatDuration(bucket.reset_in_seconds)}`
    : ''

  return style(`quota ${bar} ${pct}%${reset}`, bucketColor(pct), { noColor: ctx.noColor })
}
