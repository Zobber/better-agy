#!/usr/bin/env node
/**
 * PostInvocation hook for context-meter.
 * Silent by default (statusLine shows the live bar); when alerts=true in PLUGIN_DATA/config.json,
 * warns via zero-context user_markdown once estimated context reaches dangerAt.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAX_TAIL_BYTES = 512 * 1024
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
  return process.env.PLUGIN_DATA || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'plugin_data', 'context-meter')
}

function readTailUtf8 (filePath) {
  const stat = fs.statSync(filePath)
  if (!stat.isFile() || stat.size === 0) return ''
  if (stat.size <= MAX_TAIL_BYTES) return fs.readFileSync(filePath, 'utf8')
  const fd = fs.openSync(filePath, 'r')
  const buf = Buffer.alloc(MAX_TAIL_BYTES)
  let bytesRead = 0
  try {
    bytesRead = fs.readSync(fd, buf, 0, MAX_TAIL_BYTES, stat.size - MAX_TAIL_BYTES)
  } finally {
    fs.closeSync(fd)
  }
  const text = buf.subarray(0, bytesRead).toString('utf8')
  const nl = text.indexOf('\n')
  return nl >= 0 ? text.slice(nl + 1) : text
}

function latestInputTokens (transcriptPath) {
  let raw
  try {
    raw = readTailUtf8(transcriptPath)
  } catch {
    return 0
  }
  let latest = 0
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line)
      if (row && typeof row === 'object' && row.type === 'PLANNER_RESPONSE') {
        const input = typeof row.input_tokens === 'number' && Number.isFinite(row.input_tokens) && row.input_tokens > 0
          ? row.input_tokens
          : 0
        const cacheRead = typeof row.cache_read_tokens === 'number' && Number.isFinite(row.cache_read_tokens) && row.cache_read_tokens > 0
          ? row.cache_read_tokens
          : 0
        if (input + cacheRead > 0) latest = input + cacheRead
      }
    } catch {
      // Ignore partial lines.
    }
  }
  return latest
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
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg) || cfg.alerts !== true || typeof payload?.transcriptPath !== 'string' || !payload.transcriptPath) return {}

  const windowSize = typeof cfg.windowSize === 'number' && Number.isFinite(cfg.windowSize) && cfg.windowSize >= 8_000 && cfg.windowSize <= 10_000_000
    ? Math.round(cfg.windowSize)
    : 200_000
  const dangerAt = typeof cfg.dangerAt === 'number' && Number.isFinite(cfg.dangerAt) && cfg.dangerAt >= 1 && cfg.dangerAt <= 100
    ? Math.round(cfg.dangerAt)
    : 75
  const tokens = latestInputTokens(payload.transcriptPath)
  if (tokens <= 0) return {}

  const pct = Math.min(100, Math.round((tokens / windowSize) * 100))
  if (pct < dangerAt) return {}

  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: '',
          metadata: {
            user_markdown: `⚠ **Context window at ~${pct}%** — consider running \`/compact\` or starting a fresh session with \`/new\`.`
          }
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
