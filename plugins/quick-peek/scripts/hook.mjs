#!/usr/bin/env node
/**
 * PostInvocation hook for quick-peek.
 * Reads the latest PLANNER_RESPONSE from transcriptPath, finds existing referenced files,
 * and renders a compact zero-context user_markdown card with clickable file:// links.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { extractExistingPaths } from './paths.mjs'
import { formatBytes } from './preview.mjs'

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
    const url = `${pathToFileURL(f.absPath).href}${hash}`
    const meta = f.lines !== null ? `${f.lines}L · ${formatBytes(f.sizeBytes)}` : formatBytes(f.sizeBytes)
    return `[${label}](${url}) *(${meta})*`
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
    const raw = fs.readFileSync(0, 'utf8').trim()
    if (raw) out = handlePostInvocation(JSON.parse(raw))
  } catch {
    out = {}
  }
  process.stdout.write(`${JSON.stringify(out)}\n`)
  process.exit(0)
}
