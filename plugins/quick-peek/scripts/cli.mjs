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
  let open = false
  const positional = []
  let endOfOpts = false

  for (const arg of argv) {
    if (!endOfOpts && arg === '--') {
      endOfOpts = true
      continue
    }
    if (!endOfOpts && arg === '--open') {
      open = true
    } else if (!endOfOpts && arg.startsWith('--')) {
      write(`Unknown option: ${arg}\n`)
      return 1
    } else {
      positional.push(arg)
    }
  }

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
    const n1 = Math.max(1, Number(suffix[2]))
    const n2 = suffix[3] ? Number(suffix[3]) : null
    if (n2) {
      start = Math.min(n1, n2)
      end = Math.max(n1, n2)
    } else {
      start = Math.max(1, n1 - CENTER_RADIUS)
      end = n1 + CENTER_RADIUS
      highlight = n1
    }
  }

  if (open) {
    const resolved = path.resolve(file)
    if (!fs.existsSync(resolved)) {
      write(`File not found: ${resolved}\n`)
      return 1
    }
    const ok = revealInFileManager(resolved)
    write(ok ? `Revealed ${resolved}\n` : `Could not open file manager for ${file}\n`)
    return ok ? 0 : 1
  }

  if (positional[1]) {
    const m = positional[1].match(/^(\d+)(?:-(\d+))?$/)
    if (!m) {
      write(`Invalid line range: ${positional[1]} (expected <line> or <start-end>)\n`)
      return 1
    }
    const a = Math.max(1, Number(m[1]))
    const b = m[2] ? Math.max(1, Number(m[2])) : a + 39
    start = Math.min(a, b)
    end = Math.max(a, b)
    highlight = null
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
