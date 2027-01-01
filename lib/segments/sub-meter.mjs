/**
 * Sub Meter statusLine segment: displays remaining Antigravity quota bars & reset timers.
 * Pairs active model family's weekly (7d) and rolling (5h) buckets side-by-side when available,
 * otherwise falls back to exact/fuzzy model match or lowest-remaining enabled bucket.
 */
import path from 'node:path'

import { COLORS, formatDuration, progressBar, style } from '../ansi.mjs'
import { isSafeKey, readPlainObjectSafe, stripCtrl } from '../fs-utils.mjs'

const WINDOW_BUCKET_RE = /^(.+?)-(weekly|7d|5h|daily|24h)$/i
const THIRD_PARTY_MODEL_RE = /(?:^|[^a-z0-9])(claude|gpt|opus|sonnet|haiku|o1|o3|o4|3p)(?:$|[^a-z0-9])/i
const GEMINI_MODEL_RE = /(?:^|[^a-z0-9])(gemini|orchestrator)(?:$|[^a-z0-9])/i
const VALID_MODES = new Set(['auto', 'lowest', 'all'])
const MAX_CACHE_AGE_MS = 10 * 60 * 1000
const MAX_FUTURE_SKEW_MS = 60_000

function readFreshQuotaCache (pluginDataDir, now, preloaded) {
  const cached = preloaded !== undefined
    ? preloaded
    : readPlainObjectSafe(path.join(pluginDataDir, 'sub-meter', 'quota-cache.json'), null)
  if (
    cached &&
    typeof cached.fetchedAt === 'number' &&
    Number.isFinite(cached.fetchedAt) &&
    cached.fetchedAt <= now + MAX_FUTURE_SKEW_MS &&
    now - cached.fetchedAt <= MAX_CACHE_AGE_MS &&
    cached.quota &&
    typeof cached.quota === 'object' &&
    !Array.isArray(cached.quota)
  ) {
    return cached.quota
  }
  return null
}

function parseResetMs (bucket) {
  if (typeof bucket?.reset_time === 'string' && bucket.reset_time) {
    const ms = Date.parse(bucket.reset_time)
    if (Number.isFinite(ms)) return ms
  }
  return null
}

/**
 * Monotonically merge agy-cli's in-memory payload quota with our fresh background cache:
 * - Expired cached windows (reset_time <= now) are skipped so they never override fresh resets.
 * - A strictly later ISO reset_time always wins (quota window rolled over).
 * - Within the same window, the lower remaining_fraction wins; disabled flags are preserved.
 */
function mergeQuotaSources (payloadQuota, cachedQuota, now) {
  const hasPayload = payloadQuota && typeof payloadQuota === 'object' && !Array.isArray(payloadQuota)
  if (!cachedQuota) return hasPayload ? payloadQuota : null
  if (!hasPayload) return cachedQuota

  const merged = Object.create(null)
  for (const [id, pb] of Object.entries(payloadQuota)) {
    if (isSafeKey(id)) merged[id] = pb
  }

  for (const [id, cb] of Object.entries(cachedQuota)) {
    if (!isSafeKey(id)) continue
    if (!cb || typeof cb.remaining_fraction !== 'number' || !Number.isFinite(cb.remaining_fraction)) continue
    const cReset = parseResetMs(cb)
    if (cReset !== null && cReset <= now) continue

    const pb = merged[id]
    if (!pb || typeof pb.remaining_fraction !== 'number' || !Number.isFinite(pb.remaining_fraction)) {
      merged[id] = cb
      continue
    }
    if (pb.disabled === true) continue

    const pReset = parseResetMs(pb)
    if (cReset === null && pReset !== null) continue
    if (cReset !== null && pReset !== null && Math.abs(cReset - pReset) > 60_000) {
      if (cReset > pReset) merged[id] = cb
      continue
    }
    if (cb.remaining_fraction < pb.remaining_fraction) {
      merged[id] = { ...pb, ...cb }
    }
  }
  return merged
}

function enabledBuckets (quota) {
  if (!quota || typeof quota !== 'object' || Array.isArray(quota)) return []
  return Object.entries(quota).filter(
    ([id, b]) => isSafeKey(id) && b && b.disabled !== true && typeof b.remaining_fraction === 'number' && Number.isFinite(b.remaining_fraction)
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

function resolveResetSeconds (bucket, now = Date.now()) {
  // Prefer absolute ISO reset_time so countdown ticks down live even when agy-cli caches reset_in_seconds.
  if (typeof bucket.reset_time === 'string' && bucket.reset_time) {
    const ms = Date.parse(bucket.reset_time) - now
    if (Number.isFinite(ms)) return ms > 0 ? Math.round(ms / 1000) : 0
  }
  if (typeof bucket.reset_in_seconds === 'number' && Number.isFinite(bucket.reset_in_seconds) && bucket.reset_in_seconds >= 1) {
    return Math.round(bucket.reset_in_seconds)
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
    const target = modelId.toLowerCase()
    // Prefer exact bucket ID match before substring fallback so shorter IDs never shadow exact ones.
    const exact = entries.find(([id]) => id.toLowerCase() === target)
    if (exact) return exact
    const fuzzy = entries.find(([id]) => {
      const low = id.toLowerCase()
      return target.includes(low) || low.includes(target)
    })
    if (fuzzy) return fuzzy
  }
  const sorted = [...entries].sort((a, b) => a[1].remaining_fraction - b[1].remaining_fraction)
  return sorted[0]
}

function bucketColor (pct) {
  return pct <= 20 ? COLORS.red : pct <= 50 ? COLORS.yellow : COLORS.green
}

function renderWindowItem (label, bucket, opt, now) {
  const frac = Math.max(0, Math.min(1, bucket.remaining_fraction))
  const pct = Math.round(frac * 100)
  const bar = progressBar(frac, 8)
  const secs = resolveResetSeconds(bucket, now)
  const reset = secs > 0 ? ` (${formatDuration(secs)})` : ''
  return style(`${label} ${bar} ${pct}%${reset}`, bucketColor(pct), opt)
}

/**
 * @param {object} payload - agy-cli snake_case statusLine payload
 * @param {{ pluginDataDir: string, noColor: boolean, now?: number, quotaCache?: object | null }} ctx
 * @returns {string}
 */
export function renderSubMeter (payload, ctx) {
  const cfg = readPlainObjectSafe(path.join(ctx.pluginDataDir, 'sub-meter', 'config.json'), {})
  const mode = typeof cfg.mode === 'string' && VALID_MODES.has(cfg.mode) ? cfg.mode : 'auto'
  const now = ctx.now ?? Date.now()
  const cachedQuota = readFreshQuotaCache(ctx.pluginDataDir, now, ctx.quotaCache)
  const effectiveQuota = mergeQuotaSources(payload?.quota, cachedQuota, now)
  const entries = enabledBuckets(effectiveQuota)
  if (entries.length === 0) return ''

  const opt = { noColor: ctx.noColor }
  const sep = style(' · ', COLORS.dim, opt)

  if (mode === 'all' && entries.length > 1) {
    const parts = [...entries]
      .sort((a, b) => a[1].remaining_fraction - b[1].remaining_fraction)
      .map(([id, b]) => {
        const cleanId = stripCtrl(id).trim() || 'bucket'
        const pct = Math.round(Math.max(0, Math.min(1, b.remaining_fraction)) * 100)
        return style(`${cleanId} ${pct}%`, bucketColor(pct), opt)
      })
    return `${style('quota', COLORS.dim, opt)} ${parts.join(sep)}`
  }

  if (mode === 'auto') {
    const modelId = typeof payload?.model?.id === 'string' ? payload.model.id : ''
    const exactNonWindow = modelId
      ? entries.find(([id]) => id === modelId && !parseWindowBucket(id))
      : null
    if (!exactNonWindow) {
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
        const rendered = items.map(item => renderWindowItem(item.label, item.bucket, opt, now))
        return `${style('quota', COLORS.dim, opt)} ${rendered.join(sep)}`
      }
    }
  }

  const selected = selectBucket(entries, payload?.model?.id, mode)
  if (!selected) return ''

  const [id, bucket] = selected
  const parsed = parseWindowBucket(id)
  if (parsed) {
    return `${style('quota', COLORS.dim, opt)} ${renderWindowItem(parsed.label, bucket, opt, now)}`
  }

  const frac = Math.max(0, Math.min(1, bucket.remaining_fraction))
  const pct = Math.round(frac * 100)
  const bar = progressBar(frac, 8)
  const secs = resolveResetSeconds(bucket, now)
  const reset = secs > 0 ? ` · ${formatDuration(secs)}` : ''

  return style(`quota ${bar} ${pct}%${reset}`, bucketColor(pct), opt)
}
