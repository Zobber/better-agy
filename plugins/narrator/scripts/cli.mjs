#!/usr/bin/env node
/**
 * CLI manager for /narrator (toggle, on, off, status, voice, rate, test).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { defaultDataDir } from './hook.mjs'
import { isValidVoice, speakDetached } from './speaker.mjs'

function loadConfig (dataDir) {
  try {
    return { enabled: false, maxChars: 350, ...JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8')) }
  } catch {
    return { enabled: false, maxChars: 350 }
  }
}

function saveConfig (dataDir, cfg) {
  fs.mkdirSync(dataDir, { recursive: true })
  const target = path.join(dataDir, 'config.json')
  const tmp = `${target}.tmp.${process.pid}`
  fs.writeFileSync(tmp, `${JSON.stringify(cfg, null, 2)}\n`)
  fs.renameSync(tmp, target)
}

/**
 * @param {string[]} argv
 * @param {{ dataDir?: string, write?: (s: string) => void }} [opts]
 */
export function runCli (argv, opts = {}) {
  const dataDir = opts.dataDir || defaultDataDir()
  const write = opts.write || (s => process.stdout.write(s))
  const cfg = loadConfig(dataDir)
  const [cmd = 'toggle', arg] = argv

  if (cmd === 'on' || cmd === 'off' || cmd === 'toggle') {
    cfg.enabled = cmd === 'toggle' ? !cfg.enabled : cmd === 'on'
    saveConfig(dataDir, cfg)
    write(`Narrator ${cfg.enabled ? 'enabled 🔊' : 'disabled ⏸'}.\n`)
    return 0
  }

  if (cmd === 'voice') {
    const voiceName = argv.slice(1).join(' ').trim()
    if (voiceName && !isValidVoice(voiceName)) {
      write('Invalid voice name: use letters, digits, spaces, parentheses, dots, or hyphens (cannot start with "-").\n')
      return 1
    }
    cfg.voice = voiceName || undefined
    saveConfig(dataDir, cfg)
    write(`Narrator voice set to ${cfg.voice || 'system default'}.\n`)
    return 0
  }

  if (cmd === 'rate') {
    const n = Number(arg)
    if (!Number.isFinite(n) || n < 80 || n > 400) {
      write('Rate must be a number between 80 and 400 wpm.\n')
      return 1
    }
    cfg.rate = n
    saveConfig(dataDir, cfg)
    write(`Narrator rate set to ${n} wpm.\n`)
    return 0
  }

  if (cmd === 'test') {
    const ok = speakDetached('Narrator is active for Antigravity.', { voice: cfg.voice, rate: cfg.rate })
    write(ok ? 'Spoke test message.\n' : 'No supported TTS binary found on this system.\n')
    return ok ? 0 : 1
  }

  write(`Narrator: ${cfg.enabled ? 'on 🔊' : 'off ⏸'} · voice=${cfg.voice || 'default'} · rate=${cfg.rate || 'default'}\n`)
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
