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
// Pass file path strictly through BETTER_AGY_PATH env var — never interpolate paths into PowerShell source.
const WIN_REVEAL_PS = '$p = $env:BETTER_AGY_PATH; if ($p) { Start-Process explorer.exe -ArgumentList (\'/select,"\' + $p + \'"\') }'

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
 * Render a numbered slice of a text file cleanly, optionally marking a focused line.
 * @param {string} filePath
 * @param {number} [startLine=1]
 * @param {number} [endLine=40]
 * @param {number | null} [highlightLine=null]
 */
export function previewFile (filePath, startLine = 1, endLine = 40, highlightLine = null) {
  const abs = path.resolve(filePath)
  const stat = fs.statSync(abs)
  if (!stat.isFile()) return `${abs} is not a regular file.\n`
  if (stat.size > MAX_PREVIEW_BYTES) {
    return `${abs} (${formatBytes(stat.size)}, exceeds ${formatBytes(MAX_PREVIEW_BYTES)} preview cap — open in editor or use --open)\n`
  }
  const raw = fs.readFileSync(abs, 'utf8')
  if (raw.includes('\0')) return `${abs} (${formatBytes(stat.size)}, binary file — preview skipped)\n`
  const lines = raw.split('\n')
  const lo = Math.max(1, startLine)
  const hi = Math.min(lines.length, Math.max(lo, endLine))
  const pad = String(hi).length

  const out = [`${abs} (${formatBytes(stat.size)}, ${lines.length} lines)`, '']
  for (let i = lo; i <= hi; i++) {
    const gutter = highlightLine !== null ? (i === highlightLine ? '> ' : '  ') : ''
    out.push(`${gutter}${String(i).padStart(pad)} | ${lines[i - 1]}`)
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
  const abs = platform === 'win32' ? filePath : path.resolve(filePath)

  if (platform === 'darwin') {
    return { cmd: 'open', args: ['-R', abs], env, detached: false }
  }

  const wsl = isWslEnv(platform, env, release)
  if (platform === 'win32' || wsl) {
    const winPath = wsl ? (opts.toWindowsPath ?? defaultToWindowsPath)(abs) : abs
    // Reject quotes or line breaks so /select,"<path>" cannot split into extra explorer.exe arguments.
    if (!winPath || /["\r\n]/.test(winPath)) return null
    const encoded = Buffer.from(WIN_REVEAL_PS, 'utf16le').toString('base64')
    const childEnv = { ...env, BETTER_AGY_PATH: winPath }
    if (wsl) childEnv.WSLENV = appendWslEnv(env.WSLENV, 'BETTER_AGY_PATH')
    return {
      cmd: 'powershell.exe',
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
