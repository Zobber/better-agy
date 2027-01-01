#!/usr/bin/env node
/**
 * CLI configuration helper for token-meter (/tokens).
 * Reads/writes PLUGIN_DATA/config.json ({ inline: boolean }).
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

function defaultDataDir () {
  return process.env.PLUGIN_DATA || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'plugin_data', 'token-meter')
}

function stripCtrl (text) {
  return String(text ?? '').replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, '')
}

function loadConfig (dataDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { inline: parsed.inline === true }
    }
  } catch {}
  return { inline: false }
}

function saveConfig (dataDir, cfg) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const target = path.join(dataDir, 'config.json')
  const tmp = `${target}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(cfg, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
    fs.renameSync(tmp, target)
    fs.chmodSync(target, 0o600)
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }) } catch {}
    throw err
  }
}

/**
 * @param {string[]} argv
 * @param {{ dataDir?: string, write?: (s: string) => void }} [opts]
 */
export function runCli (argv, opts = {}) {
  const dataDir = opts.dataDir || defaultDataDir()
  const write = opts.write || (s => process.stdout.write(s))
  const cfg = loadConfig(dataDir)
  const [cmd, arg] = argv

  if (cmd === 'inline') {
    if (arg !== 'on' && arg !== 'off') {
      write('Usage: inline <on|off>\n')
      return 1
    }
    cfg.inline = arg === 'on'
    saveConfig(dataDir, cfg)
    write(`token-meter inline cards ${cfg.inline ? 'enabled' : 'disabled'}.\n`)
    return 0
  }

  if (!cmd || cmd === 'status') {
    write(`token-meter: statusLine segment active · inline cards=${cfg.inline ? 'on' : 'off'}\n`)
    return 0
  }

  write(`Unknown subcommand: ${stripCtrl(cmd)}. Usage: status | inline <on|off>\n`)
  return 1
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
