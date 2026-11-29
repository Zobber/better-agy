/**
 * File snippet previewer and OS file-manager revealer for /peek.
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

export function formatBytes (bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${bytes} B`
}

const MAX_PREVIEW_BYTES = 2 * 1024 * 1024

/** Render a numbered slice of a text file cleanly. */
export function previewFile (filePath, startLine = 1, endLine = 40) {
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
    out.push(`${String(i).padStart(pad)} | ${lines[i - 1]}`)
  }
  return `${out.join('\n')}\n`
}

/** Reveal a file in Finder (macOS), Explorer (Windows), or xdg-open (Linux). */
export function revealInFileManager (filePath) {
  const abs = path.resolve(filePath)
  if (process.platform === 'darwin') return spawnSync('open', ['-R', abs], { stdio: 'ignore' }).status === 0
  if (process.platform === 'win32') return spawnSync('explorer.exe', [`/select,${abs}`], { stdio: 'ignore' }).status === 0
  return spawnSync('xdg-open', [path.dirname(abs)], { stdio: 'ignore' }).status === 0
}
