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

function stripCtrl (text) {
  return String(text ?? '').replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, '')
}

function isInsideDir (rootDir, targetPath) {
  const rel = path.relative(rootDir, targetPath)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

function resolveConfinedTarget (file, cwd) {
  const rootDir = path.resolve(cwd)
  let realRoot
  try {
    realRoot = fs.realpathSync(rootDir)
  } catch {
    realRoot = rootDir
  }
  const absPath = path.isAbsolute(file) ? path.resolve(file) : path.resolve(rootDir, file)
  let lstat
  let realPath
  try {
    lstat = fs.lstatSync(absPath)
    realPath = fs.realpathSync(absPath)
  } catch {
    return { ok: false, error: `File not found: ${stripCtrl(absPath)}` }
  }
  if (!isInsideDir(realRoot, realPath)) {
    return { ok: false, error: `Refused path outside workspace: ${stripCtrl(file)}` }
  }
  return { ok: true, absPath, realPath, lstat }
}

export function runCli (argv, opts = {}) {
  const write = typeof opts === 'function' ? opts : (opts.write || (s => process.stdout.write(s)))
  const cwd = typeof opts === 'object' && opts?.cwd ? opts.cwd : process.cwd()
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
      write(`Unknown option: ${stripCtrl(arg)}\n`)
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
  const rawCandidate = path.isAbsolute(rawTarget) ? path.resolve(rawTarget) : path.resolve(cwd, rawTarget)
  const suffix = rawTarget.match(LINE_SUFFIX_RE)
  if (suffix && suffix[1] && !fs.existsSync(rawCandidate)) {
    file = suffix[1]
    const n1 = Math.max(1, Number(suffix[2]))
    const n2 = suffix[3] !== undefined ? Math.max(1, Number(suffix[3])) : null
    if (n2 !== null) {
      start = Math.min(n1, n2)
      end = Math.max(n1, n2)
    } else {
      start = Math.max(1, n1 - CENTER_RADIUS)
      end = n1 + CENTER_RADIUS
      highlight = n1
    }
  }

  const target = resolveConfinedTarget(file, cwd)
  if (!target.ok) {
    write(`${target.error}\n`)
    return 1
  }

  if (open) {
    if (target.lstat.isSymbolicLink()) {
      write(`Refusing to open symlinked file: ${stripCtrl(target.absPath)}\n`)
      return 1
    }
    const ok = revealInFileManager(target.realPath)
    write(ok ? `Revealed ${stripCtrl(target.realPath)}\n` : `Could not open file manager for ${stripCtrl(file)}\n`)
    return ok ? 0 : 1
  }

  if (positional[1]) {
    const m = positional[1].match(/^(\d+)(?:-(\d+))?$/)
    if (!m) {
      write(`Invalid line range: ${stripCtrl(positional[1])} (expected <line> or <start-end>)\n`)
      return 1
    }
    const a = Math.max(1, Number(m[1]))
    const b = m[2] ? Math.max(1, Number(m[2])) : a + 39
    start = Math.min(a, b)
    end = Math.max(a, b)
    highlight = null
  }

  try {
    write(previewFile(target.realPath, start, end, highlight))
    return 0
  } catch (err) {
    write(`Cannot preview ${stripCtrl(file)}: ${stripCtrl(err.message)}\n`)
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
