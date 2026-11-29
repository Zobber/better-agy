/**
 * Token Meter statusLine segment: shows turn input/output/cache tokens and session totals.
 */
import { COLORS, formatCompact, style } from '../ansi.mjs'
import { readTranscriptMetrics } from '../transcript.mjs'

/**
 * @param {object} payload - agy-cli snake_case statusLine payload
 * @param {{ noColor: boolean }} ctx
 * @returns {string}
 */
export function renderTokenMeter (payload, ctx) {
  const cw = payload?.context_window
  const cur = cw?.current_usage
  const hasPayloadMetrics = cur?.input_tokens != null && cur?.output_tokens != null &&
    cw?.total_input_tokens != null && cw?.total_output_tokens != null
  // Only scan transcript.jsonl when the statusLine payload omits turn or session counts.
  const fromTranscript = !hasPayloadMetrics && payload?.transcript_path
    ? readTranscriptMetrics(payload.transcript_path)
    : null
  const turnIn = Number(cur?.input_tokens ?? fromTranscript?.lastTurn.input ?? 0)
  const turnOut = Number(cur?.output_tokens ?? fromTranscript?.lastTurn.output ?? 0)
  const cache = Number(
    cur?.cache_read_input_tokens ??
    cur?.cache_read_tokens ??
    fromTranscript?.lastTurn.cacheRead ??
    0
  )
  const totalIn = Number(cw?.total_input_tokens ?? fromTranscript?.session.input ?? 0)
  const totalOut = Number(cw?.total_output_tokens ?? fromTranscript?.session.output ?? 0)

  if (turnIn === 0 && turnOut === 0 && totalIn === 0 && totalOut === 0) return ''

  const opt = { noColor: ctx.noColor }
  const parts = [
    style(`↑${formatCompact(turnIn || totalIn)}`, COLORS.blue, opt),
    style(`↓${formatCompact(turnOut || totalOut)}`, COLORS.green, opt)
  ]
  if (cache > 0) parts.push(style(`c${formatCompact(cache)}`, COLORS.amber, opt))
  if (totalIn > turnIn || totalOut > turnOut) {
    parts.push(style(`Σ${formatCompact(totalIn)}/${formatCompact(totalOut)}`, COLORS.dim, opt))
  }
  return parts.join(' ')
}
