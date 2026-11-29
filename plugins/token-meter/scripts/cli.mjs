#!/usr/bin/env node
/**
 * CLI configuration helper for token-meter (/tokens).
 * Reads/writes PLUGIN_DATA/config.json ({ inline: boolean }).
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

function defaultDataDir () {
  return process.env.PLUGIN_DATA || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'plugin_data', 'token-meter')
}

function loadConfig (dataDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'))
  } catch {
    return { inline: false }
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
  const [cmd, arg] = argv

  if (cmd === 'inline' && (arg === 'on' || arg === 'off')) {
    cfg.inline = arg === 'on'
    saveConfig(dataDir, cfg)
    write(`token-meter inline cards ${cfg.inline ? 'enabled' : 'disabled'}.\n`)
    return 0
  }

  write(`token-meter: statusLine segment active · inline cards=${cfg.inline ? 'on' : 'off'}\n`)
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
