/**
 * Token Meter statusLine segment: shows turn input/output/cache tokens and session totals.
 */
import path from 'node:path'

import { COLORS, formatCompact, style } from '../ansi.mjs'
import { readTranscriptMetrics } from '../transcript.mjs'

function toNonNeg (value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/**
 * @param {object} payload - agy-cli snake_case statusLine payload
 * @param {{ pluginDataDir?: string, noColor: boolean }} ctx
 * @returns {string}
 */
export function renderTokenMeter (payload, ctx) {
  const cw = payload?.context_window
  const cur = cw?.current_usage
  const hasSessionTotals = cw?.total_input_tokens != null && cw?.total_output_tokens != null
  const hasPayloadMetrics = cur?.input_tokens != null && cur?.output_tokens != null && hasSessionTotals
  // Only scan transcript.jsonl when the statusLine payload omits turn or session counts.
  const fromTranscript = !hasPayloadMetrics && payload?.transcript_path
    ? readTranscriptMetrics(payload.transcript_path, {
      tailOnly: hasSessionTotals,
      cacheDir: ctx.pluginDataDir ? path.join(ctx.pluginDataDir, 'token-meter') : undefined
    })
    : null
  const turnIn = toNonNeg(cur?.input_tokens ?? fromTranscript?.lastTurn.input ?? 0)
  const turnOut = toNonNeg(cur?.output_tokens ?? fromTranscript?.lastTurn.output ?? 0)
  const cache = toNonNeg(
    cur?.cache_read_input_tokens ??
    cur?.cache_read_tokens ??
    fromTranscript?.lastTurn.cacheRead ??
    0
  )
  const totalIn = toNonNeg(cw?.total_input_tokens ?? fromTranscript?.session.input ?? 0)
  const totalOut = toNonNeg(cw?.total_output_tokens ?? fromTranscript?.session.output ?? 0)

  if (turnIn === 0 && turnOut === 0 && cache === 0 && totalIn === 0 && totalOut === 0) return ''

  const hasTurn = turnIn > 0 || turnOut > 0
  const showIn = hasTurn ? turnIn : totalIn
  const showOut = hasTurn ? turnOut : totalOut

  const opt = { noColor: ctx.noColor }
  const parts = [
    style(`↑${formatCompact(showIn)}`, COLORS.blue, opt),
    style(`↓${formatCompact(showOut)}`, COLORS.green, opt)
  ]
  if (cache > 0) parts.push(style(`c${formatCompact(cache)}`, COLORS.amber, opt))
  if (totalIn > showIn || totalOut > showOut) {
    parts.push(style(`Σ${formatCompact(totalIn)}/${formatCompact(totalOut)}`, COLORS.dim, opt))
  }
  return parts.join(' ')
}
