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

function defaultDataDir () {
  return process.env.PLUGIN_DATA || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'plugin_data', 'context-meter')
}

const MAX_TAIL_BYTES = 512 * 1024

function readTailUtf8 (filePath) {
  const stat = fs.statSync(filePath)
  if (stat.size <= MAX_TAIL_BYTES) return fs.readFileSync(filePath, 'utf8')
  const fd = fs.openSync(filePath, 'r')
  const buf = Buffer.alloc(MAX_TAIL_BYTES)
  try {
    fs.readSync(fd, buf, 0, MAX_TAIL_BYTES, stat.size - MAX_TAIL_BYTES)
  } finally {
    fs.closeSync(fd)
  }
  const text = buf.toString('utf8')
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
      if (row.type === 'PLANNER_RESPONSE' && typeof row.input_tokens === 'number') {
        latest = row.input_tokens + (typeof row.cache_read_tokens === 'number' ? row.cache_read_tokens : 0)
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
  let cfg = {}
  try {
    cfg = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'))
  } catch {
    return {}
  }
  if (cfg?.alerts !== true || !payload?.transcriptPath) return {}

  const windowSize = Number(cfg.windowSize) || 200_000
  const dangerAt = typeof cfg.dangerAt === 'number' ? cfg.dangerAt : 75
  const tokens = latestInputTokens(payload.transcriptPath)
  const pct = Math.round((tokens / windowSize) * 100)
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
    const raw = fs.readFileSync(0, 'utf8').trim()
    if (raw) out = handlePostInvocation(JSON.parse(raw))
  } catch {
    out = {}
  }
  process.stdout.write(`${JSON.stringify(out)}\n`)
  process.exit(0)
}
