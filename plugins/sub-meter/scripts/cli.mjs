#!/usr/bin/env node
/**
 * CLI configuration helper for sub-meter (/quota-bar).
 * Persists bucket selection mode (auto | lowest | all) into PLUGIN_DATA/config.json.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const VALID_MODES = new Set(['auto', 'lowest', 'all'])

function defaultDataDir () {
  return process.env.PLUGIN_DATA || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'plugin_data', 'sub-meter')
}

function loadConfig (dataDir) {
  try {
    return { mode: 'auto', ...JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8')) }
  } catch {
    return { mode: 'auto' }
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

  if (cmd === 'mode') {
    if (!VALID_MODES.has(arg)) {
      write('Usage: mode <auto|lowest|all>\n')
      return 1
    }
    cfg.mode = arg
    saveConfig(dataDir, cfg)
    write(`sub-meter mode set to ${cfg.mode}.\n`)
    return 0
  }

  write(`sub-meter: mode=${cfg.mode} (shows remaining quota in better-agy statusLine)\n`)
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
