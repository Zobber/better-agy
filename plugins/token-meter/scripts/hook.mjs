#!/usr/bin/env node
/**
 * PostInvocation hook for token-meter (optional inline mode).
 * Silent by default so statusLine users see no duplicate output; when PLUGIN_DATA/config.json
 * has { "inline": true }, emits a zero-context user_markdown token line from transcriptPath.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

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

function readTranscriptTotals (transcriptPath) {
  let raw
  try {
    raw = fs.readFileSync(transcriptPath, 'utf8')
  } catch {
    return null
  }
  let turn = null
  let totalIn = 0
  let totalOut = 0
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line)
      if (row.type !== 'PLANNER_RESPONSE') continue
      const input = Number(row.input_tokens) || 0
      const output = Number(row.output_tokens) || 0
      const cache = Number(row.cache_read_tokens) || 0
      totalIn += input
      totalOut += output
      turn = { input, output, cache }
    } catch {
      // Ignore partial NDJSON lines.
    }
  }
  return turn ? { turn, totalIn, totalOut } : null
}

/**
 * @param {{ transcriptPath?: string }} payload
 * @param {{ dataDir?: string }} [options]
 */
export function handlePostInvocation (payload, options = {}) {
  const dataDir = options.dataDir || defaultDataDir()
  let cfg = {}
  try {
    cfg = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'))
  } catch {
    return {}
  }
  if (cfg?.inline !== true || !payload?.transcriptPath) return {}

  const stats = readTranscriptTotals(payload.transcriptPath)
  if (!stats) return {}

  const { turn, totalIn, totalOut } = stats
  const cachePart = turn.cache > 0 ? ` · cache \`${compact(turn.cache)}\`` : ''
  const md = `↑ \`${compact(turn.input)}\` · ↓ \`${compact(turn.output)}\`${cachePart} · session \`${compact(totalIn)}/${compact(totalOut)}\``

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
    const raw = fs.readFileSync(0, 'utf8').trim()
    if (raw) out = handlePostInvocation(JSON.parse(raw))
  } catch {
    out = {}
  }
  process.stdout.write(`${JSON.stringify(out)}\n`)
  process.exit(0)
}
