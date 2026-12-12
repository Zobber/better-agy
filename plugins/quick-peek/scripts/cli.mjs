#!/usr/bin/env node
/**
 * CLI for /peek: previews numbered file slices or reveals a file in the OS file manager.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { previewFile, revealInFileManager } from './preview.mjs'

const LINE_SUFFIX_RE = /^(.*):(\d+)(?:-(\d+))?(?::\d+)?$/
const CENTER_RADIUS = 15

export function runCli (argv, write = s => process.stdout.write(s)) {
  const flags = new Set(argv.filter(a => a.startsWith('--')))
  const positional = argv.filter(a => !a.startsWith('--'))
  const rawTarget = positional[0]
  if (!rawTarget) {
    write('Usage: peek <file-path[:line|-end]> [start-end] [--open]\n')
    return 1
  }

  let file = rawTarget
  let start = 1
  let end = 40
  let highlight = null

  // Parse trailing :line or :start-end without splitting Windows drive letters (e.g. C:\foo.js:42).
  const suffix = rawTarget.match(LINE_SUFFIX_RE)
  if (suffix && suffix[1] && !fs.existsSync(rawTarget)) {
    file = suffix[1]
    const n1 = Number(suffix[2])
    const n2 = suffix[3] ? Number(suffix[3]) : null
    if (n2) {
      start = n1
      end = n2
    } else {
      start = Math.max(1, n1 - CENTER_RADIUS)
      end = n1 + CENTER_RADIUS
      highlight = n1
    }
  }

  if (flags.has('--open')) {
    const ok = revealInFileManager(file)
    write(ok ? `Revealed ${path.resolve(file)}\n` : `Could not open file manager for ${file}\n`)
    return ok ? 0 : 1
  }

  if (positional[1]) {
    const m = positional[1].match(/^(\d+)(?:-(\d+))?$/)
    if (m) {
      start = Number(m[1])
      end = m[2] ? Number(m[2]) : start + 39
      highlight = null
    }
  }

  try {
    write(previewFile(file, start, end, highlight))
    return 0
  } catch (err) {
    write(`Cannot preview ${file}: ${err.message}\n`)
    return 1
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
  process.exit(runCli(process.argv.slice(2)))
}
