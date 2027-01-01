/**
 * Cross-platform non-blocking OS TTS launcher (macOS say, Linux spd-say/espeak-ng, Windows/WSL SAPI).
 * Passes text strictly via argv or environment variables — never interpolates into shell strings.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

const SAFE_VOICE_RE = /^[A-Za-z0-9][A-Za-z0-9 _().-]{0,63}$/
const SAFE_LANG_RE = /^[a-z]{2}(?:-[A-Za-z]{2})?$/
// Pass text via BETTER_AGY_SPEECH env var so long utterances never hit Windows's 32KB command-line cap.
const WIN_SPEAK_PS = 'Add-Type -AssemblyName System.Speech; $t = $env:BETTER_AGY_SPEECH; if ($t) { $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.Speak($t) }'

function isWslEnv (platform, env, release) {
  if (platform !== 'linux') return false
  return Boolean(env.WSL_DISTRO_NAME || env.WSL_INTEROP) || /microsoft/i.test(release || '')
}

function appendWslEnv (existing, varName) {
  const parts = String(existing || '').split(':').filter(Boolean)
  if (!parts.some(p => p.split('/')[0] === varName)) parts.push(varName)
  return parts.join(':')
}

function resolveWindowsPowerShell (env) {
  const configured = typeof env?.SystemRoot === 'string' ? env.SystemRoot : (typeof env?.SYSTEMROOT === 'string' ? env.SYSTEMROOT : '')
  const safe = configured && /^[a-z]:[\\/]/i.test(configured) && !configured.includes('..')
  const root = safe ? configured.replace(/[\\/]+$/, '') : 'C:\\Windows'
  return `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
}

function commandExistsInPath (bin, env = process.env) {
  const dirs = String(env.PATH || '').split(path.delimiter).filter(Boolean)
  for (const dir of dirs) {
    const candidate = path.join(dir, bin)
    try {
      if (!fs.statSync(candidate).isFile()) continue
      fs.accessSync(candidate, fs.constants.X_OK)
      return true
    } catch {}
  }
  return false
}

/** Validate an OS voice name so it cannot inject CLI option flags (e.g. `-o`). */
export function isValidVoice (voice) {
  return typeof voice === 'string' && SAFE_VOICE_RE.test(voice)
}

/**
 * Build the executable + argument list for OS speech synthesis.
 * @param {string} text
 * @param {{ platform?: string, voice?: string, rate?: number, lang?: 'es' | 'en', env?: NodeJS.ProcessEnv, release?: string }} [opts]
 */
export function buildSpeakCommand (text, opts = {}) {
  const clean = String(text || '').trim()
  if (!clean) return null
  const platform = opts.platform || process.platform
  const env = opts.env ?? process.env
  const release = opts.release ?? os.release()

  if (platform === 'darwin') {
    const args = []
    if (typeof opts.rate === 'number' && Number.isFinite(opts.rate) && opts.rate >= 1) {
      const clampedRate = Math.max(80, Math.min(400, Math.round(opts.rate)))
      args.push('-r', String(clampedRate))
    }
    if (opts.voice && isValidVoice(opts.voice)) args.push('-v', String(opts.voice))
    // macOS `say` parses leading `-` as an option flag; pad with a space to prevent flag injection.
    args.push(clean.startsWith('-') ? ` ${clean}` : clean)
    return { cmd: 'say', args, env }
  }

  const wsl = isWslEnv(platform, env, release)
  if (platform === 'win32' || wsl) {
    const encoded = Buffer.from(WIN_SPEAK_PS, 'utf16le').toString('base64')
    const childEnv = { ...env, BETTER_AGY_SPEECH: clean }
    if (wsl) childEnv.WSLENV = appendWslEnv(env.WSLENV, 'BETTER_AGY_SPEECH')
    return {
      // On native Windows, resolve absolute SystemRoot path so a powershell.exe in cwd cannot hijack TTS.
      cmd: wsl ? 'powershell.exe' : resolveWindowsPowerShell(env),
      args: ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      env: childEnv
    }
  }

  if (platform === 'linux') {
    const lang = typeof opts.lang === 'string' && SAFE_LANG_RE.test(opts.lang) ? opts.lang : 'en'
    if (commandExistsInPath('spd-say', env)) {
      return { cmd: 'spd-say', args: ['-l', lang, '--', clean], env }
    }
    if (commandExistsInPath('espeak-ng', env)) {
      return { cmd: 'espeak-ng', args: ['-v', lang, '--', clean], env }
    }
    if (commandExistsInPath('espeak', env)) {
      return { cmd: 'espeak', args: ['-v', lang, '--', clean], env }
    }
    return null
  }

  return null
}

/** Spawn TTS detached in the background so Stop hooks return immediately (<50ms). */
export function speakDetached (text, opts = {}) {
  const spec = buildSpeakCommand(text, opts)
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
