/**
 * Sub Meter statusLine segment: displays remaining Antigravity quota bars & reset timers.
 * Pairs active model family's weekly (7d) and rolling (5h) buckets side-by-side when available,
 * otherwise falls back to exact/fuzzy model match or lowest-remaining enabled bucket.
 */
import fs from 'node:fs'
import path from 'node:path'

import { COLORS, formatDuration, progressBar, style } from '../ansi.mjs'

const WINDOW_BUCKET_RE = /^(.+?)-(weekly|7d|5h|daily|24h)$/i
const THIRD_PARTY_MODEL_RE = /\b(claude|gpt|opus|sonnet|haiku|o1|o3|o4|3p)\b/i
const GEMINI_MODEL_RE = /\b(gemini|orchestrator)\b/i

function readConfig (pluginDataDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(pluginDataDir, 'sub-meter', 'config.json'), 'utf8'))
  } catch {
    return {}
  }
}

function enabledBuckets (quota) {
  if (!quota || typeof quota !== 'object' || Array.isArray(quota)) return []
  return Object.entries(quota).filter(
    ([, b]) => b && b.disabled !== true && typeof b.remaining_fraction === 'number' && Number.isFinite(b.remaining_fraction)
  )
}

function parseWindowBucket (id) {
  const m = String(id).match(WINDOW_BUCKET_RE)
  if (!m) return null
  const suffix = m[2].toLowerCase()
  const isWeekly = suffix === 'weekly' || suffix === '7d'
  return {
    family: m[1].toLowerCase(),
    label: isWeekly ? '7d' : (suffix === 'daily' ? '24h' : suffix),
    // Always display weekly quota on the left and the shorter 5h window next to it.
    order: isWeekly ? 0 : 1
  }
}

function resolveResetSeconds (bucket) {
  if (typeof bucket.reset_in_seconds === 'number' && Number.isFinite(bucket.reset_in_seconds) && bucket.reset_in_seconds > 0) {
    return bucket.reset_in_seconds
  }
  if (typeof bucket.reset_time === 'string' && bucket.reset_time) {
    const ms = Date.parse(bucket.reset_time) - Date.now()
    if (Number.isFinite(ms) && ms > 0) return Math.round(ms / 1000)
  }
  return 0
}

function selectWindowFamily (familyMap, model) {
  const hint = `${model?.id || ''} ${model?.display_name || ''}`.toLowerCase()
  if (THIRD_PARTY_MODEL_RE.test(hint) && familyMap.has('3p')) return '3p'
  if (GEMINI_MODEL_RE.test(hint) && familyMap.has('gemini')) return 'gemini'

  const families = [...familyMap.keys()].sort((a, b) => b.length - a.length)
  const matched = families.find(f => hint.includes(f))
  if (matched) return matched

  // Fall back to the family with the tightest remaining quota bottleneck.
  let bestFamily = families[0]
  let lowestFrac = Infinity
  for (const [family, items] of familyMap) {
    const minFrac = Math.min(...items.map(i => i.bucket.remaining_fraction))
    if (minFrac < lowestFrac) {
      lowestFrac = minFrac
      bestFamily = family
    }
  }
  return bestFamily
}

function selectBucket (entries, modelId, mode) {
  if (entries.length === 0) return null

  if (mode !== 'lowest' && typeof modelId === 'string' && modelId) {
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

function renderWindowItem (label, bucket, opt) {
  const frac = Math.max(0, Math.min(1, bucket.remaining_fraction))
  const pct = Math.round(frac * 100)
  const bar = progressBar(frac, 8)
  const secs = resolveResetSeconds(bucket)
  const reset = secs > 0 ? ` (${formatDuration(secs)})` : ''
  return style(`${label} ${bar} ${pct}%${reset}`, bucketColor(pct), opt)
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

  const opt = { noColor: ctx.noColor }
  const sep = style(' · ', COLORS.dim, opt)

  if (mode === 'all' && entries.length > 1) {
    const parts = [...entries]
      .sort((a, b) => a[1].remaining_fraction - b[1].remaining_fraction)
      .map(([id, b]) => {
        const pct = Math.round(Math.max(0, Math.min(1, b.remaining_fraction)) * 100)
        return style(`${id} ${pct}%`, bucketColor(pct), opt)
      })
    return `${style('quota', COLORS.dim, opt)} ${parts.join(sep)}`
  }

  if (mode === 'auto') {
    const familyMap = new Map()
    for (const [id, bucket] of entries) {
      const parsed = parseWindowBucket(id)
      if (!parsed) continue
      if (!familyMap.has(parsed.family)) familyMap.set(parsed.family, [])
      familyMap.get(parsed.family).push({ ...parsed, bucket })
    }
    if (familyMap.size > 0) {
      const family = selectWindowFamily(familyMap, payload?.model)
      const items = [...familyMap.get(family)].sort((a, b) => a.order - b.order)
      const rendered = items.map(item => renderWindowItem(item.label, item.bucket, opt))
      return `${style('quota', COLORS.dim, opt)} ${rendered.join(sep)}`
    }
  }

  const selected = selectBucket(entries, payload?.model?.id, mode)
  if (!selected) return ''

  const [id, bucket] = selected
  const parsed = parseWindowBucket(id)
  if (parsed) {
    return `${style('quota', COLORS.dim, opt)} ${renderWindowItem(parsed.label, bucket, opt)}`
  }

  const frac = Math.max(0, Math.min(1, bucket.remaining_fraction))
  const pct = Math.round(frac * 100)
  const bar = progressBar(frac, 8)
  const secs = resolveResetSeconds(bucket)
  const reset = secs > 0 ? ` · ${formatDuration(secs)}` : ''

  return style(`quota ${bar} ${pct}%${reset}`, bucketColor(pct), opt)
}
