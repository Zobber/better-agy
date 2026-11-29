#!/usr/bin/env node
/**
 * CLI for /peek: previews numbered file slices or reveals a file in the OS file manager.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { previewFile, revealInFileManager } from './preview.mjs'

export function runCli (argv, write = s => process.stdout.write(s)) {
  const flags = new Set(argv.filter(a => a.startsWith('--')))
  const positional = argv.filter(a => !a.startsWith('--'))
  const file = positional[0]
  if (!file) {
    write('Usage: peek <file-path> [start-end] [--open]\n')
    return 1
  }

  if (flags.has('--open')) {
    const ok = revealInFileManager(file)
    write(ok ? `Revealed ${path.resolve(file)}\n` : `Could not open file manager for ${file}\n`)
    return ok ? 0 : 1
  }

  let start = 1
  let end = 40
  if (positional[1]) {
    const m = positional[1].match(/^(\d+)(?:-(\d+))?$/)
    if (m) {
      start = Number(m[1])
      end = m[2] ? Number(m[2]) : start + 39
    }
  }

  try {
    write(previewFile(file, start, end))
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
