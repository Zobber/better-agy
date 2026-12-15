/**
 * Cross-platform non-blocking OS TTS launcher (macOS say, Linux spd-say/espeak-ng, Windows SAPI).
 * Passes text strictly via argv or UTF-16LE base64 — never interpolates into a shell string.
 */
import { spawn, spawnSync } from 'node:child_process'

const SAFE_VOICE_RE = /^[A-Za-z0-9][A-Za-z0-9 _().-]{0,63}$/

function commandExists (bin) {
  const probe = process.platform === 'win32' ? 'where' : 'which'
  return spawnSync(probe, [bin], { stdio: 'ignore' }).status === 0
}

/** Validate an OS voice name so it cannot inject CLI option flags (e.g. `-o`). */
export function isValidVoice (voice) {
  return typeof voice === 'string' && SAFE_VOICE_RE.test(voice)
}

/**
 * Build the executable + argument list for OS speech synthesis.
 * @param {string} text
 * @param {{ platform?: string, voice?: string, rate?: number, lang?: 'es' | 'en' }} [opts]
 */
export function buildSpeakCommand (text, opts = {}) {
  const clean = String(text || '').trim()
  if (!clean) return null
  const platform = opts.platform || process.platform

  if (platform === 'darwin') {
    const args = []
    if (opts.rate) args.push('-r', String(Math.round(opts.rate)))
    if (opts.voice && isValidVoice(opts.voice)) args.push('-v', String(opts.voice))
    // macOS `say` parses leading `-` as an option flag; pad with a space to prevent flag injection.
    args.push(clean.startsWith('-') ? ` ${clean}` : clean)
    return { cmd: 'say', args }
  }

  if (platform === 'linux') {
    const lang = opts.lang || 'en'
    if (commandExists('spd-say')) {
      return { cmd: 'spd-say', args: ['-l', lang, '--', clean] }
    }
    if (commandExists('espeak-ng')) {
      return { cmd: 'espeak-ng', args: ['-v', lang, '--', clean] }
    }
    if (commandExists('espeak')) {
      return { cmd: 'espeak', args: ['-v', lang, '--', clean] }
    }
    return null
  }

  if (platform === 'win32') {
    // Pass text via UTF-16LE encoded script using base64 payload to avoid any shell escaping bugs.
    const b64Text = Buffer.from(clean, 'utf8').toString('base64')
    const ps = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $t = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64Text}')); $s.Speak($t)`
    const encoded = Buffer.from(ps, 'utf16le').toString('base64')
    return { cmd: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded] }
  }

  return null
}

/** Spawn TTS detached in the background so Stop hooks return immediately (<50ms). */
export function speakDetached (text, opts = {}) {
  const spec = buildSpeakCommand(text, opts)
  if (!spec) return false
  try {
    const child = spawn(spec.cmd, spec.args, { detached: true, stdio: 'ignore' })
    child.on('error', () => {})
    child.unref()
    return true
  } catch {
    return false
  }
}
