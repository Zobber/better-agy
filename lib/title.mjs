#!/usr/bin/env node
/**
 * Dynamic terminal window title script for agy-cli.
 * Contract: reads snake_case session JSON from stdin, prints a single plain-text line (no ANSI).
 */
import path from 'node:path'

import { isDirectRun, readStdinBounded } from './fs-utils.mjs'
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
  const state = payload?.agent_state
  const glyph = typeof state === 'string' && Object.hasOwn(STATE_GLYPH, state) ? STATE_GLYPH[state] : '●'
  const rawDir = payload?.workspace?.project_dir || payload?.cwd || ''
  const dir = typeof rawDir === 'string' ? rawDir : ''
  const base = dir ? path.basename(dir) : ''
  const name = base || (dir ? dir : 'agy')
  const rawPct = payload?.context_window?.used_percentage
  const pct = typeof rawPct === 'number' && Number.isFinite(rawPct)
    ? ` · ${Math.max(0, Math.min(100, Math.round(rawPct)))}%`
    : ''
  // Strip C0/C1 control chars and bidi/line-separator overrides to prevent OSC title injection.
  return `${glyph} ${name}${pct} — agy`.replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, ' ')
}

if (isDirectRun(import.meta.url)) {
  try {
    const raw = readStdinBounded()
    if (raw) {
      const payload = JSON.parse(raw)
      try {
        scheduleBackgroundUpdate()
      } catch {
        // Background update scheduling is strictly best-effort and must never fail title.
      }
      const line = renderTitle(payload)
      if (line) process.stdout.write(`${line}\n`)
    }
  } catch {
    // Always exit 0 on malformed stdin.
  }
  process.exit(0)
}
