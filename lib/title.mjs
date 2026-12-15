#!/usr/bin/env node
/**
 * Dynamic terminal window title script for agy-cli.
 * Contract: reads snake_case session JSON from stdin, prints a single plain-text line (no ANSI).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { scheduleBackgroundUpdate } from './updater.mjs'

const STATE_GLYPH = {
  idle: '●',
  working: '⚡',
  tool_use: '⚙',
  reviewing: '👀',
  authenticating: '🔑',
  initializing: '…',
  error: '✖'
}

/**
 * Format a clean single-line window title from agy-cli session state.
 * @param {object} payload
 * @returns {string}
 */
export function renderTitle (payload) {
  const glyph = STATE_GLYPH[payload?.agent_state] ?? '●'
  const dir = payload?.workspace?.project_dir || payload?.cwd || ''
  const name = dir ? path.basename(dir) : 'agy'
  const rawPct = payload?.context_window?.used_percentage
  const pct = typeof rawPct === 'number' && Number.isFinite(rawPct)
    ? ` · ${Math.round(rawPct)}%`
    : ''
  // Strip all C0/C1 control characters (including BEL \x07 and ST \x9c) to prevent OSC title injection.
  return `${glyph} ${name}${pct} — agy`.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')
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
    scheduleBackgroundUpdate()
  } catch {
    // Background update scheduling is strictly best-effort and must never fail title.
  }
  try {
    const raw = fs.readFileSync(0, 'utf8').trim()
    if (raw) {
      const line = renderTitle(JSON.parse(raw))
      if (line) process.stdout.write(`${line}\n`)
    }
  } catch {
    // Always exit 0 on malformed stdin.
  }
  process.exit(0)
}
