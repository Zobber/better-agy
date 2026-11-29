#!/usr/bin/env node
/**
 * Stop hook for narrator.
 * Reads latest PLANNER_RESPONSE from transcriptPath when enabled in PLUGIN_DATA/config.json,
 * sanitizes it, and spawns detached OS speech synthesis. Always returns `{}` and exits 0.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { speakDetached } from './speaker.mjs'
import { cleanForSpeech, detectLanguage } from './text.mjs'

export function defaultDataDir () {
  return process.env.PLUGIN_DATA || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'plugin_data', 'narrator')
}

const MAX_TAIL_BYTES = 512 * 1024

function readTailUtf8 (filePath) {
  const stat = fs.statSync(filePath)
  if (stat.size <= MAX_TAIL_BYTES) return fs.readFileSync(filePath, 'utf8')
  // Read only the trailing window so long transcripts stay O(1) in hooks.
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

function readLatestResponse (transcriptPath) {
  let raw
  try {
    raw = readTailUtf8(transcriptPath)
  } catch {
    return ''
  }
  let latest = ''
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line)
      if (row.type === 'PLANNER_RESPONSE' && typeof row.content === 'string' && row.content.trim()) {
        latest = row.content
      }
    } catch {
      // Ignore partial lines.
    }
  }
  return latest
}

/**
 * @param {{ transcriptPath?: string, terminationReason?: string }} payload
 * @param {{ dataDir?: string, speak?: (text: string, opts: object) => boolean }} [options]
 */
export function handleStop (payload, options = {}) {
  if (payload?.terminationReason && payload.terminationReason !== 'NO_TOOL_CALL') return {}
  if (!payload?.transcriptPath) return {}

  const dataDir = options.dataDir || defaultDataDir()
  let cfg = {}
  try {
    cfg = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'))
  } catch {
    return {}
  }
  if (cfg?.enabled !== true) return {}

  const latest = readLatestResponse(payload.transcriptPath)
  const speech = cleanForSpeech(latest, Number(cfg.maxChars) || 350)
  if (!speech) return {}

  const speak = options.speak || speakDetached
  speak(speech, {
    voice: cfg.voice,
    rate: cfg.rate,
    lang: detectLanguage(speech)
  })
  return {}
}

function isDirectRun () {
  try {
    return fs.realpathSync(process.argv[1] || '') === fs.realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isDirectRun()) {
  try {
    const raw = fs.readFileSync(0, 'utf8').trim()
    if (raw) handleStop(JSON.parse(raw))
  } catch {
    // Always fail open.
  }
  process.stdout.write('{}\n')
  process.exit(0)
}
