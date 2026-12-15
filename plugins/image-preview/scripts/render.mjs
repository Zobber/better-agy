#!/usr/bin/env node
/**
 * Image Preview renderer.
 * - `--mode agent` (default): prints compact metadata + file:// link (never dumps base64
 *   escapes into agent tool output); optionally opens OS QuickLook with `--open`.
 * - `--mode tty`: renders inline via Kitty or iTerm2 graphics protocol when attached to a TTY.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { inspectImage } from './inspect.mjs'

// Open via shell default viewer without leaking explorer.exe processes; path passes strictly via env var.
const WIN_OPEN_PS = 'if ($env:BETTER_AGY_PATH) { Invoke-Item -LiteralPath $env:BETTER_AGY_PATH }'

function formatSize (bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${bytes} B`
}

function isWslEnv (platform, env, release) {
  if (platform !== 'linux') return false
  return Boolean(env.WSL_DISTRO_NAME || env.WSL_INTEROP) || /microsoft/i.test(release || '')
}

function defaultToWindowsPath (linuxPath) {
  const res = spawnSync('wslpath', ['-w', linuxPath], { encoding: 'utf8' })
  return res.status === 0 ? res.stdout.trim() : null
}

function appendWslEnv (existing, varName) {
  const parts = String(existing || '').split(':').filter(Boolean)
  if (!parts.some(p => p.split('/')[0] === varName)) parts.push(varName)
  return parts.join(':')
}

/**
 * Build the safe OS viewer command for macOS, Linux, Windows, and WSL.
 * @param {string} absPath
 * @param {{ platform?: string, env?: NodeJS.ProcessEnv, release?: string, toWindowsPath?: (p: string) => string | null }} [opts]
 */
export function buildOpenCommand (absPath, opts = {}) {
  const platform = opts.platform ?? process.platform
  const env = opts.env ?? process.env
  const release = opts.release ?? os.release()

  if (platform === 'darwin') {
    return { cmd: 'qlmanage', args: ['-p', absPath], fallback: { cmd: 'open', args: [absPath] }, env, detached: false }
  }

  const wsl = isWslEnv(platform, env, release)
  if (platform === 'win32' || wsl) {
    const winPath = wsl ? (opts.toWindowsPath ?? defaultToWindowsPath)(absPath) : absPath
    if (!winPath) return null
    const encoded = Buffer.from(WIN_OPEN_PS, 'utf16le').toString('base64')
    const childEnv = { ...env, BETTER_AGY_PATH: winPath }
    if (wsl) childEnv.WSLENV = appendWslEnv(env.WSLENV, 'BETTER_AGY_PATH')
    return {
      cmd: 'powershell.exe',
      args: ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      env: childEnv,
      detached: true
    }
  }

  return { cmd: 'xdg-open', args: [absPath], env, detached: true }
}

function openExternal (absPath) {
  const spec = buildOpenCommand(absPath)
  if (!spec) return false
  if (spec.detached) {
    try {
      const child = spawn(spec.cmd, spec.args, { detached: true, stdio: 'ignore', env: spec.env })
      child.on('error', () => {})
      child.unref()
      return true
    } catch {
      return false
    }
  }
  const res = spawnSync(spec.cmd, spec.args, { stdio: 'ignore', env: spec.env })
  if (res.status === 0) return true
  if (spec.fallback) return spawnSync(spec.fallback.cmd, spec.fallback.args, { stdio: 'ignore', env: spec.env }).status === 0
  return false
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
    if (meta.format === 'UNKNOWN') {
      write(`Refusing to open non-image file: ${absPath}\n`)
      return 1
    }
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
