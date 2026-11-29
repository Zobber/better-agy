/**
 * Safe NDJSON transcript reader for Antigravity conversation transcripts.
 * Extracts turn/session token totals and latest PLANNER_RESPONSE text without throwing.
 */
import fs from 'node:fs'

const ZERO = { input: 0, output: 0, cacheRead: 0 }

/**
 * Parse an Antigravity transcript.jsonl file into aggregate metrics and last response.
 * Ignores malformed lines so mid-write flushes never crash hooks or statusLine.
 * @param {string | undefined} transcriptPath
 */
export function readTranscriptMetrics (transcriptPath) {
  const empty = { lastTurn: { ...ZERO }, session: { ...ZERO }, lastResponse: '' }
  if (!transcriptPath) return empty

  let raw
  try {
    raw = fs.readFileSync(transcriptPath, 'utf8')
  } catch {
    return empty
  }

  const session = { ...ZERO }
  let lastTurn = { ...ZERO }
  let lastResponse = ''

  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    let row
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    if (row.type !== 'PLANNER_RESPONSE') continue

    const input = Number(row.input_tokens) || 0
    const output = Number(row.output_tokens) || 0
    const cacheRead = Number(row.cache_read_tokens) || 0
    session.input += input
    session.output += output
    session.cacheRead += cacheRead
    lastTurn = { input, output, cacheRead }

    if (typeof row.content === 'string' && row.content.trim()) {
      lastResponse = row.content
    }
  }

  return { lastTurn, session, lastResponse }
}
