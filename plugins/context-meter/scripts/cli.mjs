#!/usr/bin/env node
/**
 * CLI configuration helper for context-meter (/context-bar).
 * Persists warnAt, dangerAt, and inline alerts into PLUGIN_DATA/config.json.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

function defaultDataDir () {
  return process.env.PLUGIN_DATA || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'plugin_data', 'context-meter')
}

function loadConfig (dataDir) {
  try {
    return { warnAt: 50, dangerAt: 75, alerts: false, ...JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8')) }
  } catch {
    return { warnAt: 50, dangerAt: 75, alerts: false }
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

  if (argv[0] === 'set') {
    for (let i = 1; i < argv.length; i++) {
      if (argv[i] === '--warn' && argv[i + 1]) {
        const n = Number(argv[++i])
        if (Number.isFinite(n) && n >= 1 && n <= 100) cfg.warnAt = Math.round(n)
      } else if (argv[i] === '--danger' && argv[i + 1]) {
        const n = Number(argv[++i])
        if (Number.isFinite(n) && n >= 1 && n <= 100) cfg.dangerAt = Math.round(n)
      } else if (argv[i] === '--window' && argv[i + 1]) {
        const n = Number(argv[++i])
        if (Number.isFinite(n) && n >= 8_000 && n <= 10_000_000) cfg.windowSize = Math.round(n)
      } else if (argv[i] === '--alerts' && argv[i + 1]) {
        cfg.alerts = argv[++i] === 'on'
      }
    }
    if (cfg.warnAt >= cfg.dangerAt) {
      write(`Invalid thresholds: --warn (${cfg.warnAt}%) must be lower than --danger (${cfg.dangerAt}%).\n`)
      return 1
    }
    saveConfig(dataDir, cfg)
  }

  const winPart = cfg.windowSize ? ` · window=${cfg.windowSize}` : ''
  write(`context-meter: warn=${cfg.warnAt}% · danger=${cfg.dangerAt}% · alerts=${cfg.alerts ? 'on' : 'off'}${winPart}\n`)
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
