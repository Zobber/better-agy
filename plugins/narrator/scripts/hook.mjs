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
      if (row && typeof row === 'object' && row.type === 'PLANNER_RESPONSE' && typeof row.content === 'string' && row.content.trim()) {
        latest = row.content
      }
    } catch {
      // Ignore partial lines.
    }
  }
  return latest
}

/**
 * @param {{ transcriptPath?: string, terminationReason?: string, fullyIdle?: boolean }} payload
 * @param {{ dataDir?: string, speak?: (text: string, opts: object) => boolean }} [options]
 */
export function handleStop (payload, options = {}) {
  if (payload?.terminationReason && payload.terminationReason !== 'NO_TOOL_CALL') return {}
  if (payload?.fullyIdle === false) return {}
  if (!payload?.transcriptPath) return {}

  const dataDir = options.dataDir || defaultDataDir()
  let cfg = null
  try {
    cfg = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'))
  } catch {
    return {}
  }
  if (!cfg || typeof cfg !== 'object' || cfg.enabled !== true) return {}

  const maxChars = typeof cfg.maxChars === 'number' && Number.isFinite(cfg.maxChars)
    ? Math.max(100, Math.min(2000, Math.round(cfg.maxChars)))
    : 350
  const latest = readLatestResponse(payload.transcriptPath)
  const speech = cleanForSpeech(latest, maxChars)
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
    const raw = readStdinBounded()
    if (raw) handleStop(JSON.parse(raw))
  } catch {
    // Always fail open.
  }
  process.stdout.write('{}\n')
  process.exit(0)
}
