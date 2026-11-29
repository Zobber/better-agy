#!/usr/bin/env node
/**
 * Composable statusLine engine for agy-cli.
 * Contract: reads snake_case session JSON from stdin, writes ANSI-colored status line to stdout.
 * Always exits 0 even on malformed input so agy-cli never auto-disables the statusLine.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { COLORS, style } from './ansi.mjs'
import { resolvePaths } from './paths.mjs'
import { getEnabledPlugins } from './plugins.mjs'
import { renderAfterBadge } from './segments/after.mjs'
import { renderContextMeter } from './segments/context-meter.mjs'
import { renderNarratorBadge } from './segments/narrator.mjs'
import { renderSubMeter } from './segments/sub-meter.mjs'
import { renderTimeMachineBadge } from './segments/time-machine.mjs'
import { renderTokenMeter } from './segments/token-meter.mjs'

// Owned segment registry: never dynamically executes workspace plugin JS.
const SEGMENTS = [
  ['context-meter', renderContextMeter],
  ['token-meter', renderTokenMeter],
  ['sub-meter', renderSubMeter],
  ['after', renderAfterBadge],
  ['time-machine', renderTimeMachineBadge],
  ['narrator', renderNarratorBadge]
]

/**
 * Compose all enabled better-agy statusLine segments into a single formatted line.
 * @param {object} payload - agy-cli statusLine stdin JSON
 * @param {{ enabledPlugins?: Set<string>, pluginDataDir?: string, env?: NodeJS.ProcessEnv }} [options]
 * @returns {string}
 */
export function renderStatusLine (payload, options = {}) {
  const env = options.env ?? process.env
  const enabled = options.enabledPlugins ?? getEnabledPlugins({ env })
  const pluginDataDir = options.pluginDataDir ?? resolvePaths(env).pluginDataDir
  const noColor = Boolean(env.NO_COLOR)
  const ctx = { pluginDataDir, noColor }

  const rendered = []
  for (const [pluginName, renderFn] of SEGMENTS) {
    if (!enabled.has(pluginName)) continue
    try {
      const part = renderFn(payload, ctx)
      if (part) rendered.push(part)
    } catch {
      // Fail open per segment so one corrupted state file never hides other meters.
    }
  }

  if (rendered.length === 0) return ''
  const sep = style(' · ', COLORS.dim, { noColor })
  return rendered.join(sep)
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
    if (raw) {
      const payload = JSON.parse(raw)
      const line = renderStatusLine(payload)
      if (line) process.stdout.write(`${line}\n`)
    }
  } catch {
    // Silent exit 0 on malformed stdin per agy-cli statusLine contract.
  }
  process.exit(0)
}
