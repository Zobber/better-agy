/**
 * File snippet previewer and cross-platform OS file-manager revealer (macOS, Linux, Windows, WSL) for /peek.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'

export function formatBytes (bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${bytes} B`
}

const MAX_PREVIEW_BYTES = 2 * 1024 * 1024
const MAX_PREVIEW_LINES = 200
const WSL_UNC_RE = /^\\\\wsl(?:\.localhost|\$)\\[^\\]+\\/i
// Pass file path strictly through BETTER_AGY_PATH env var and resolve explorer.exe via SystemRoot.
const WIN_REVEAL_PS = '$p = $env:BETTER_AGY_PATH; if ($p) { $exp = Join-Path $env:SystemRoot "explorer.exe"; Start-Process $exp -ArgumentList (\'/select,"\' + $p + \'"\') }'

function stripCtrl (text) {
  return String(text ?? '').replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, '')
}

function resolveWindowsPowerShell (env) {
  const configured = typeof env?.SystemRoot === 'string' ? env.SystemRoot : (typeof env?.SYSTEMROOT === 'string' ? env.SYSTEMROOT : '')
  const safe = configured && /^[a-z]:[\\/]/i.test(configured) && !configured.includes('..')
  const root = safe ? configured.replace(/[\\/]+$/, '') : 'C:\\Windows'
  return `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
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
 * Render a numbered slice of a text file cleanly, optionally marking a focused line.
 * Caps rendered lines to MAX_PREVIEW_LINES so large ranges never flood agent context.
 * @param {string} filePath
 * @param {number} [startLine=1]
 * @param {number} [endLine=40]
 * @param {number | null} [highlightLine=null]
 */
export function previewFile (filePath, startLine = 1, endLine = 40, highlightLine = null) {
  const abs = path.resolve(filePath)
  const displayAbs = stripCtrl(abs)
  const stat = fs.statSync(abs)
  if (!stat.isFile()) return `${displayAbs} is not a regular file.\n`
  if (stat.size > MAX_PREVIEW_BYTES) {
    return `${displayAbs} (${formatBytes(stat.size)}, exceeds ${formatBytes(MAX_PREVIEW_BYTES)} preview cap — open in editor or use --open)\n`
  }
  const raw = fs.readFileSync(abs, 'utf8')
  if (raw.includes('\0')) return `${displayAbs} (${formatBytes(stat.size)}, binary file — preview skipped)\n`
  if (raw.length === 0) return `${displayAbs} (0 B, 0 lines)\n`

  const lines = raw.endsWith('\n') ? raw.slice(0, -1).split('\n') : raw.split('\n')
  const lo = Math.max(1, Number.isFinite(startLine) ? Math.floor(startLine) : 1)
  if (lo > lines.length) {
    return `${displayAbs} (${formatBytes(stat.size)}, ${lines.length} lines — requested start line ${lo} is past EOF)\n`
  }
  const requestedHi = Math.min(lines.length, Math.max(lo, Number.isFinite(endLine) ? Math.floor(endLine) : lo + 39))
  const capped = requestedHi - lo + 1 > MAX_PREVIEW_LINES
  const hi = capped ? lo + MAX_PREVIEW_LINES - 1 : requestedHi
  const pad = String(hi).length

  const out = [`${displayAbs} (${formatBytes(stat.size)}, ${lines.length} lines)`, '']
  for (let i = lo; i <= hi; i++) {
    const gutter = highlightLine !== null ? (i === highlightLine ? '> ' : '  ') : ''
    out.push(`${gutter}${String(i).padStart(pad)} | ${lines[i - 1]}`)
  }
  if (capped) {
    out.push('', `... truncated to ${MAX_PREVIEW_LINES} lines (requested ${lo}-${requestedHi}).`)
  }
  return `${out.join('\n')}\n`
}

/**
 * Build the safe platform command to reveal a file in Finder, Explorer (Windows/WSL), or xdg-open.
 * @param {string} filePath
 * @param {{ platform?: string, env?: NodeJS.ProcessEnv, release?: string, toWindowsPath?: (p: string) => string | null }} [opts]
 */
export function buildRevealCommand (filePath, opts = {}) {
  const platform = opts.platform ?? process.platform
  const env = opts.env ?? process.env
  const release = opts.release ?? os.release()
  const abs = platform === 'win32'
    ? (path.win32.isAbsolute(filePath) ? filePath : path.resolve(filePath))
    : path.resolve(filePath)

  if (platform === 'darwin') {
    return { cmd: 'open', args: ['-R', abs], env, detached: false }
  }

  const wsl = isWslEnv(platform, env, release)
  if (platform === 'win32' || wsl) {
    const winPath = wsl ? (opts.toWindowsPath ?? defaultToWindowsPath)(abs) : abs
    const isBlockedUnc = winPath && winPath.startsWith('\\\\') && !(wsl && WSL_UNC_RE.test(winPath))
    // Reject quotes, NUL, newlines, trailing backslash, and non-WSL UNC network paths (prevents arg splitting & SMB leaks).
    if (!winPath || /["\r\n\0]/.test(winPath) || winPath.endsWith('\\') || isBlockedUnc) return null
    const encoded = Buffer.from(WIN_REVEAL_PS, 'utf16le').toString('base64')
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

  return { cmd: 'xdg-open', args: [path.dirname(abs)], env, detached: true }
}

/** Reveal a file in Finder (macOS), Explorer (Windows/WSL), or xdg-open (Linux). */
export function revealInFileManager (filePath) {
  const spec = buildRevealCommand(filePath)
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
  return spawnSync(spec.cmd, spec.args, { stdio: 'ignore', env: spec.env }).status === 0
}
