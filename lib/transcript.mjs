/**
 * Safe NDJSON transcript reader for Antigravity conversation transcripts.
 * Extracts turn/session token totals and latest PLANNER_RESPONSE without loading huge files into RAM.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { StringDecoder } from 'node:string_decoder'

import { readPlainObjectSafe, writeJsonAtomic } from './fs-utils.mjs'

const ZERO = { input: 0, output: 0, cacheRead: 0 }
const CHUNK_BYTES = 64 * 1024
const TAIL_BYTES = 512 * 1024
const MAX_FULL_SCAN_BYTES = 16 * 1024 * 1024
const MAX_LINE_BYTES = 2 * 1024 * 1024

function toNonNeg (value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function parseLineIntoState (line, state) {
  if (!line.trim()) return
  let row
  try {
    row = JSON.parse(line)
  } catch {
    return
  }
  if (!row || typeof row !== 'object' || row.type !== 'PLANNER_RESPONSE') return

  const rawIn = Number(row.input_tokens)
  const rawOut = Number(row.output_tokens)
  const rawCache = Number(row.cache_read_tokens)
  const input = Number.isFinite(rawIn) && rawIn > 0 ? rawIn : 0
  const output = Number.isFinite(rawOut) && rawOut > 0 ? rawOut : 0
  const cacheRead = Number.isFinite(rawCache) && rawCache > 0 ? rawCache : 0
  state.session.input += input
  state.session.output += output
  state.session.cacheRead += cacheRead
  state.lastTurn = { input, output, cacheRead }

  if (typeof row.content === 'string' && row.content.trim()) {
    state.lastResponse = row.content
  }
}

function scanRange (fd, startOffset, endOffset, state, dropLeadingPartial) {
  let pos = startOffset
  let committedOffset = startOffset
  let leftover = ''
  let skippingLongLine = false
  let skippedFirst = !dropLeadingPartial
  const buf = Buffer.allocUnsafe(CHUNK_BYTES)
  const decoder = new StringDecoder('utf8')

  while (pos < endOffset) {
    const chunkStart = pos
    const toRead = Math.min(CHUNK_BYTES, endOffset - pos)
    const bytesRead = fs.readSync(fd, buf, 0, toRead, pos)
    if (bytesRead <= 0) break
    pos += bytesRead

    const slice = buf.subarray(0, bytesRead)
    const lastNl = slice.lastIndexOf(0x0a)
    if (lastNl >= 0) {
      committedOffset = chunkStart + lastNl + 1
    }

    const decoded = decoder.write(slice)
    if (skippingLongLine) {
      const nl = decoded.indexOf('\n')
      if (nl < 0) continue
      skippingLongLine = false
      const rest = decoded.slice(nl + 1)
      const lines = rest.split('\n')
      leftover = lines.pop() ?? ''
      for (const line of lines) {
        if (!skippedFirst) {
          skippedFirst = true
          continue
        }
        parseLineIntoState(line, state)
      }
      if (leftover.length > MAX_LINE_BYTES) {
        leftover = ''
        skippingLongLine = true
      }
      continue
    }

    const chunk = leftover + decoded
    const lines = chunk.split('\n')
    leftover = lines.pop() ?? ''

    for (const line of lines) {
      if (!skippedFirst) {
        skippedFirst = true
        continue
      }
      parseLineIntoState(line, state)
    }

    if (leftover.length > MAX_LINE_BYTES) {
      leftover = ''
      skippingLongLine = true
    }
  }
  leftover += decoder.end()
  if (leftover && !skippingLongLine && skippedFirst) {
    // Parse a complete trailing line without `\n` for display, but only advance
    // committedOffset past newline-terminated lines so mid-write turns are never lost.
    parseLineIntoState(leftover, state)
  }
  return committedOffset
}

function cacheFilePath (cacheDir, transcriptPath) {
  const key = crypto.createHash('sha256').update(path.resolve(transcriptPath)).digest('hex').slice(0, 16)
  return path.join(cacheDir, `transcript-${key}.json`)
}

/**
 * Parse an Antigravity transcript.jsonl file into aggregate metrics and last response.
 * Supports tail-only mode and incremental offset caching so the 300ms statusLine never stalls.
 * @param {string | undefined} transcriptPath
 * @param {{ tailOnly?: boolean, cacheDir?: string }} [options]
 */
export function readTranscriptMetrics (transcriptPath, options = {}) {
  const empty = { lastTurn: { ...ZERO }, session: { ...ZERO }, lastResponse: '' }
  if (!transcriptPath || typeof transcriptPath !== 'string') return empty

  let stat
  try {
    stat = fs.statSync(transcriptPath)
  } catch {
    return empty
  }
  if (!stat.isFile() || stat.size === 0) return empty

  const state = { lastTurn: { ...ZERO }, session: { ...ZERO }, lastResponse: '' }
  const cachePath = options.cacheDir ? cacheFilePath(options.cacheDir, transcriptPath) : null
  let startOffset = 0
  let dropLeadingPartial = false

  if (options.tailOnly && stat.size > TAIL_BYTES) {
    startOffset = stat.size - TAIL_BYTES
    dropLeadingPartial = true
  } else if (cachePath) {
    const cached = readPlainObjectSafe(cachePath, null)
    if (
      cached &&
      cached.ino === stat.ino &&
      typeof cached.offset === 'number' &&
      cached.offset >= 0 &&
      cached.offset <= stat.size &&
      cached.session &&
      cached.lastTurn
    ) {
      state.session = {
        input: toNonNeg(cached.session.input),
        output: toNonNeg(cached.session.output),
        cacheRead: toNonNeg(cached.session.cacheRead)
      }
      state.lastTurn = {
        input: toNonNeg(cached.lastTurn.input),
        output: toNonNeg(cached.lastTurn.output),
        cacheRead: toNonNeg(cached.lastTurn.cacheRead)
      }
      state.lastResponse = typeof cached.lastResponse === 'string' ? cached.lastResponse : ''
      if (cached.offset === stat.size) return state
      startOffset = cached.offset
    }
  }

  // Cap uncached single-tick scans on giant transcripts so statusLine never hits agy's timeout.
  if (!options.tailOnly && stat.size - startOffset > MAX_FULL_SCAN_BYTES) {
    startOffset = Math.max(0, stat.size - TAIL_BYTES)
    dropLeadingPartial = startOffset > 0
  }

  let fd = null
  try {
    fd = fs.openSync(transcriptPath, 'r')
    const endOffset = scanRange(fd, startOffset, stat.size, state, dropLeadingPartial)
    if (cachePath && !options.tailOnly && !dropLeadingPartial) {
      try {
        writeJsonAtomic(cachePath, {
          ino: stat.ino,
          offset: endOffset,
          session: state.session,
          lastTurn: state.lastTurn,
          lastResponse: state.lastResponse.slice(0, 2000)
        })
      } catch {}
    }
    return state
  } catch {
    return empty
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd) } catch {}
    }
  }
}
