#!/usr/bin/env node
/**
 * Image preview renderer for Antigravity.
 * - Agent mode: prints compact metadata + clickable file:// link, optionally opens QuickLook/OS viewer.
 * - TTY mode (`better-agy preview <path>`): emits Kitty or iTerm2 inline graphics when supported.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { inspectImage } from './inspect.mjs'

// Pass path strictly through BETTER_AGY_PATH env var — never interpolate paths into PowerShell source.
const WIN_OPEN_PS = 'if ($env:BETTER_AGY_PATH) { Invoke-Item -LiteralPath $env:BETTER_AGY_PATH }'
const WSL_UNC_RE = /^\\\\wsl(?:\.localhost|\$)\\[^\\]+\\/i

function stripCtrl (text) {
  return String(text ?? '').replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, '')
}

function resolveWindowsPowerShell (env) {
  const configured = typeof env?.SystemRoot === 'string' ? env.SystemRoot : (typeof env?.SYSTEMROOT === 'string' ? env.SYSTEMROOT : '')
  const safe = configured && /^[a-z]:[\\/]/i.test(configured) && !configured.includes('..')
  const root = safe ? configured.replace(/[\\/]+$/, '') : 'C:\\Windows'
  return `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
}

export function formatSize (bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${bytes} B`
}

function isWslEnv (platform, env, release) {
  if (platform !== 'linux') return false
  return Boolean(env.WSL_DISTRO_NAME || env.WSL_INTEROP) || /microsoft/i.test(release || '')
}

function defaultToWindowsPath (linuxPath) {
  const res = spawnSync('wslpath', ['-w', linuxPath], { encoding: 'utf8', timeout: 5000 })
  return res.status === 0 ? res.stdout.trim() : null
}

function appendWslEnv (existing, varName) {
  const parts = String(existing || '').split(':').filter(Boolean)
  if (!parts.some(p => p.split('/')[0] === varName)) parts.push(varName)
  return parts.join(':')
}

/**
 * Build the safe platform command to preview/open an image file (macOS, Windows, WSL, Linux).
 * @param {string} absPath
 * @param {{ platform?: string, env?: NodeJS.ProcessEnv, release?: string, toWindowsPath?: (p: string) => string | null }} [opts]
 */
export function buildOpenCommand (absPath, opts = {}) {
  const platform = opts.platform ?? process.platform
  const env = opts.env ?? process.env
  const release = opts.release ?? os.release()

  if (platform === 'darwin') {
    // Spawn qlmanage detached so interactive QuickLook windows never hang agent tool calls.
    return { cmd: 'qlmanage', args: ['-p', absPath], env, detached: true }
  }

  const wsl = isWslEnv(platform, env, release)
  if (platform === 'win32' || wsl) {
    const winPath = wsl ? (opts.toWindowsPath ?? defaultToWindowsPath)(absPath) : absPath
    const isBlockedUnc = winPath && winPath.startsWith('\\\\') && !(wsl && WSL_UNC_RE.test(winPath))
    if (!winPath || /[\r\n\0]/.test(winPath) || isBlockedUnc) return null
    const encoded = Buffer.from(WIN_OPEN_PS, 'utf16le').toString('base64')
    const childEnv = { ...env, BETTER_AGY_PATH: winPath }
    if (wsl) childEnv.WSLENV = appendWslEnv(env.WSLENV, 'BETTER_AGY_PATH')
    return {
      // On native Windows, resolve absolute SystemRoot path so a powershell.exe in cwd cannot hijack --open.
      cmd: wsl ? 'powershell.exe' : resolveWindowsPowerShell(env),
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
  try {
    const child = spawn(spec.cmd, spec.args, { detached: true, stdio: 'ignore', env: spec.env })
    child.on('error', () => {})
    child.unref()
    return true
  } catch {
    return false
  }
}

const MAX_INLINE_TTY_BYTES = 10 * 1024 * 1024
export const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'])
// Only non-script raster formats whose resolved extension matches detected magic bytes may be launched via --open.
const OPEN_EXT_TO_FORMAT = new Map([
  ['.png', 'PNG'],
  ['.jpg', 'JPEG'],
  ['.jpeg', 'JPEG'],
  ['.gif', 'GIF'],
  ['.webp', 'WebP']
])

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

  if (isIterm && format !== 'SVG' && format !== 'UNKNOWN') {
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
  let endOfOpts = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!endOfOpts && arg === '--') {
      endOfOpts = true
      continue
    }
    if (!endOfOpts && arg === '--mode') {
      const val = argv[++i]
      if (val !== 'agent' && val !== 'tty') {
        write(`Invalid --mode value: ${stripCtrl(val) || '(missing)'} (expected agent or tty)\n`)
        return 1
      }
      mode = val
    } else if (!endOfOpts && arg === '--open') {
      open = true
    } else if (!endOfOpts && arg.startsWith('--')) {
      write(`Unknown option: ${stripCtrl(arg)}\n`)
      return 1
    } else if (!file) {
      file = arg
    }
  }

  if (!file) {
    write('Usage: render.mjs <image-path> [--mode agent|tty] [--open]\n')
    return 1
  }

  const absPath = path.resolve(file)
  let lstat
  let realPath
  let stat
  try {
    lstat = fs.lstatSync(absPath)
    realPath = fs.realpathSync(absPath)
    stat = fs.statSync(realPath)
  } catch {
    write(`Image not found: ${stripCtrl(absPath)}\n`)
    return 1
  }
  if (!stat.isFile()) {
    write(`Not a regular file: ${stripCtrl(absPath)}\n`)
    return 1
  }

  let meta
  try {
    meta = inspectImage(realPath)
  } catch (err) {
    write(`Cannot inspect ${stripCtrl(absPath)}: ${stripCtrl(err.message)}\n`)
    return 1
  }
  const dims = meta.width && meta.height ? `${meta.width}×${meta.height} (${meta.aspectRatio})` : 'unknown dimensions'
  const url = pathToFileURL(realPath).href

  if (mode === 'tty' && process.stdout.isTTY) {
    renderInlineTty(realPath, meta.format, meta.sizeBytes, write)
  }

  write(`🖼 ${stripCtrl(path.basename(absPath))} · ${meta.format} · ${dims} · ${formatSize(meta.sizeBytes)}\n${url}\n`)

  if (open) {
    if (lstat.isSymbolicLink()) {
      write(`Refusing to open symlinked file: ${stripCtrl(absPath)}\n`)
      return 1
    }
    const realExt = path.extname(realPath).toLowerCase()
    const expectedFormat = OPEN_EXT_TO_FORMAT.get(realExt)
    if (!expectedFormat || meta.format !== expectedFormat) {
      write(`Refusing to open non-image file: ${stripCtrl(absPath)}\n`)
      return 1
    }
    if (!openExternal(realPath)) {
      write(`Could not launch external viewer for: ${stripCtrl(realPath)}\n`)
      return 1
    }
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
