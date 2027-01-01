#!/usr/bin/env node
/**
 * PostInvocation hook for token-meter (optional inline mode).
 * Silent by default so statusLine users see no duplicate output; when PLUGIN_DATA/config.json
 * has { "inline": true }, emits a zero-context user_markdown token line from transcriptPath.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { fileURLToPath } from 'node:url'

const CHUNK_BYTES = 64 * 1024
const MAX_SCAN_BYTES = 16 * 1024 * 1024
const TAIL_BYTES = 512 * 1024
const MAX_STDIN_BYTES = 2 * 1024 * 1024

function readStdinBounded () {
  const chunks = []
  let total = 0
  let eagainRetries = 0
  const buf = Buffer.allocUnsafe(64 * 1024)
  const sleepArr = new Int32Array(new SharedArrayBuffer(4))
  while (total < MAX_STDIN_BYTES) {
    let n
    try {
      n = fs.readSync(0, buf, 0, Math.min(buf.length, MAX_STDIN_BYTES - total), null)
      eagainRetries = 0
    } catch (err) {
      if (err?.code === 'EAGAIN' && eagainRetries < 20) {
        eagainRetries++
        Atomics.wait(sleepArr, 0, 0, 5)
        continue
      }
      break
    }
    if (n <= 0) break
    chunks.push(Buffer.from(buf.subarray(0, n)))
    total += n
  }
  return Buffer.concat(chunks).toString('utf8').trim()
}

function defaultDataDir () {
  return process.env.PLUGIN_DATA || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'plugin_data', 'token-meter')
}

function compact (n) {
  const num = Number(n)
  if (!Number.isFinite(num) || num <= 0) return '0'
  const v = Math.floor(num + 0.5)
  if (v < 1_000) return String(v)
  const units = [
    [1_000_000_000, 'B'],
    [1_000_000, 'M'],
    [1_000, 'k']
  ]
  for (let i = 0; i < units.length; i++) {
    const [base, suffix] = units[i]
    if (v >= base) {
      const tenths = Math.floor((v / base) * 10 + 0.5)
      if (tenths >= 10_000 && i > 0) {
        const [nextBase, nextSuffix] = units[i - 1]
        return `${(Math.floor((v / nextBase) * 10 + 0.5) / 10).toFixed(1)}${nextSuffix}`
      }
      return `${(tenths / 10).toFixed(1)}${suffix}`
    }
  }
  return String(v)
}

function toNonNeg (value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function readTranscriptTotals (transcriptPath) {
  let stat
  try {
    stat = fs.statSync(transcriptPath)
  } catch {
    return null
  }
  if (!stat.isFile() || stat.size === 0) return null

  // Stream in 64 KB chunks so session totals stay accurate past 512 KB without loading huge files into RAM.
  const startOffset = stat.size > MAX_SCAN_BYTES ? stat.size - TAIL_BYTES : 0
  let skippedFirst = startOffset === 0
  let turn = null
  let totalIn = 0
  let totalOut = 0

  const consumeLine = line => {
    if (!line.trim()) return
    try {
      const row = JSON.parse(line)
      if (!row || typeof row !== 'object' || row.type !== 'PLANNER_RESPONSE') return
      const input = toNonNeg(row.input_tokens)
      const output = toNonNeg(row.output_tokens)
      const cache = toNonNeg(row.cache_read_tokens)
      totalIn += input
      totalOut += output
      turn = { input, output, cache }
    } catch {
      // Ignore partial NDJSON lines.
    }
  }

  let fd = null
  try {
    fd = fs.openSync(transcriptPath, 'r')
    const buf = Buffer.allocUnsafe(CHUNK_BYTES)
    const decoder = new StringDecoder('utf8')
    let pos = startOffset
    let leftover = ''
    while (pos < stat.size) {
      const n = fs.readSync(fd, buf, 0, Math.min(CHUNK_BYTES, stat.size - pos), pos)
      if (n <= 0) break
      pos += n
      const lines = (leftover + decoder.write(buf.subarray(0, n))).split('\n')
      leftover = lines.pop() ?? ''
      for (const line of lines) {
        if (!skippedFirst) { skippedFirst = true; continue }
        consumeLine(line)
      }
    }
    leftover += decoder.end()
    if (leftover && skippedFirst) consumeLine(leftover)
  } catch {
    return null
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd) } catch {}
    }
  }

  return turn ? { turn, totalIn, totalOut, truncated: startOffset > 0 } : null
}

/**
 * @param {{ transcriptPath?: string }} payload
 * @param {{ dataDir?: string }} [options]
 */
export function handlePostInvocation (payload, options = {}) {
  const dataDir = options.dataDir || defaultDataDir()
  let cfg = null
  try {
    cfg = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'))
  } catch {
    return {}
  }
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg) || cfg.inline !== true || typeof payload?.transcriptPath !== 'string' || !payload.transcriptPath) return {}

  const stats = readTranscriptTotals(payload.transcriptPath)
  if (!stats) return {}

  const { turn, totalIn, totalOut, truncated } = stats
  if (turn.input === 0 && turn.output === 0 && turn.cache === 0 && totalIn === 0 && totalOut === 0) return {}
  const cachePart = turn.cache > 0 ? ` · cache \`${compact(turn.cache)}\`` : ''
  const scopeLabel = truncated ? 'recent' : 'session'
  const md = `↑ \`${compact(turn.input)}\` · ↓ \`${compact(turn.output)}\`${cachePart} · ${scopeLabel} \`${compact(totalIn)}/${compact(totalOut)}\``

  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: '',
          metadata: { user_markdown: md }
        }
      }
    ]
  }
}

function isDirectRun () {
  try {
    return fs.realpathSync(process.argv[1] || '') === fs.realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isDirectRun()) {
  let out = {}
  try {
    const raw = readStdinBounded()
    if (raw) out = handlePostInvocation(JSON.parse(raw))
  } catch {
    out = {}
  }
  process.stdout.write(`${JSON.stringify(out)}\n`)
  process.exit(0)
}
