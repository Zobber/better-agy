#!/usr/bin/env node
/**
 * PostInvocation hook for quick-peek.
 * Reads the latest PLANNER_RESPONSE from transcriptPath, finds existing referenced files,
 * and renders a compact zero-context user_markdown card with clickable file:// links.
 */
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { extractExistingPaths } from './paths.mjs'
import { formatBytes } from './preview.mjs'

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

function escapeMdLabel (text) {
  return String(text).replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, '').replace(/[[\]\\]/g, '\\$&')
}

/**
 * @param {{ cwd?: string, workspacePaths?: string[], transcriptPath?: string }} payload
 */
export function handlePostInvocation (payload) {
  const cwd = payload?.cwd || payload?.workspacePaths?.[0]
  if (!cwd || !payload?.transcriptPath) return {}

  const response = readLatestResponse(payload.transcriptPath)
  const files = extractExistingPaths(response, cwd, 6)
  if (files.length === 0) return {}

  const items = files.map(f => {
    const hash = f.line ? (f.endLine ? `#L${f.line}-L${f.endLine}` : `#L${f.line}`) : ''
    const label = f.line ? (f.endLine ? `${f.relPath}:${f.line}-${f.endLine}` : `${f.relPath}:${f.line}`) : f.relPath
    const url = `${pathToFileURL(f.absPath).href.replace(/\(/g, '%28').replace(/\)/g, '%29')}${hash}`
    const meta = f.lines !== null ? `${f.lines}L · ${formatBytes(f.sizeBytes)}` : formatBytes(f.sizeBytes)
    return `[${escapeMdLabel(label)}](${url}) *(${meta})*`
  })

  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: '',
          metadata: { user_markdown: `👁 **Quick Peek:** ${items.join(' · ')}` }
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
