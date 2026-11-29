#!/usr/bin/env node
/**
 * Image Preview renderer.
 * - `--mode agent` (default): prints compact metadata + file:// link (never dumps base64
 *   escapes into agent tool output); optionally opens OS QuickLook with `--open`.
 * - `--mode tty`: renders inline via Kitty or iTerm2 graphics protocol when attached to a TTY.
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { inspectImage } from './inspect.mjs'

function formatSize (bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${bytes} B`
}

function openExternal (absPath) {
  if (process.platform === 'darwin') {
    // qlmanage opens macOS QuickLook; fall back to `open` if unavailable.
    const ql = spawnSync('qlmanage', ['-p', absPath], { stdio: 'ignore' })
    return ql.status === 0 || spawnSync('open', [absPath], { stdio: 'ignore' }).status === 0
  }
  if (process.platform === 'win32') return spawnSync('explorer.exe', [absPath], { stdio: 'ignore' }).status === 0
  return spawnSync('xdg-open', [absPath], { stdio: 'ignore' }).status === 0
}

const MAX_INLINE_TTY_BYTES = 10 * 1024 * 1024

function renderInlineTty (absPath, format, sizeBytes, write) {
  if (sizeBytes > MAX_INLINE_TTY_BYTES) return false
  const env = process.env
  const isKitty = Boolean(env.KITTY_WINDOW_ID) || env.TERM_PROGRAM === 'ghostty' || env.TERM_PROGRAM === 'WezTerm'
  const isIterm = env.TERM_PROGRAM === 'iTerm.app'

  if (isKitty && format === 'PNG') {
    const b64 = fs.readFileSync(absPath).toString('base64')
    for (let i = 0; i < b64.length; i += 4096) {
      const chunk = b64.slice(i, i + 4096)
      const more = i + 4096 < b64.length ? 1 : 0
      const header = i === 0 ? `a=T,f=100,m=${more}` : `m=${more}`
      write(`\x1b_G${header};${chunk}\x1b\\`)
    }
    write('\n')
    return true
  }

  if (isIterm && format !== 'SVG') {
    const b64 = fs.readFileSync(absPath).toString('base64')
    write(`\x1b]1337;File=inline=1;preserveAspectRatio=1:${b64}\x07\n`)
    return true
  }

  return false
}

export function runCli (argv, write = s => process.stdout.write(s)) {
  let mode = 'agent'
  let open = false
  let file = null

  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--mode' && argv[i + 1]) mode = argv[++i]
    else if (argv[i] === '--open') open = true
    else if (!argv[i].startsWith('--') && !file) file = argv[i]
  }

  if (!file) {
    write('Usage: render.mjs <image-path> [--mode agent|tty] [--open]\n')
    return 1
  }

  const absPath = path.resolve(file)
  let stat
  try {
    stat = fs.statSync(absPath)
  } catch {
    write(`Image not found: ${absPath}\n`)
    return 1
  }
  if (!stat.isFile()) {
    write(`Not a regular file: ${absPath}\n`)
    return 1
  }

  const meta = inspectImage(absPath)
  const dims = meta.width && meta.height ? `${meta.width}×${meta.height} (${meta.aspectRatio})` : 'unknown dimensions'
  const url = pathToFileURL(absPath).href

  if (mode === 'tty' && process.stdout.isTTY) {
    renderInlineTty(absPath, meta.format, meta.sizeBytes, write)
  }

  write(`🖼 ${path.basename(absPath)} · ${meta.format} · ${dims} · ${formatSize(meta.sizeBytes)}\n${url}\n`)

  if (open) {
    openExternal(absPath)
  }
  return 0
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
