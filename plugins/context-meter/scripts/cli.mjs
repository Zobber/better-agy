#!/usr/bin/env node
/**
 * CLI configuration helper for context-meter (/context-bar).
 * Persists warnAt, dangerAt, windowSize, and inline alerts into PLUGIN_DATA/config.json.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

function defaultDataDir () {
  return process.env.PLUGIN_DATA || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'plugin_data', 'context-meter')
}

function stripCtrl (text) {
  return String(text ?? '').replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, '')
}

function loadConfig (dataDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const rawWarn = typeof parsed.warnAt === 'number' && Number.isFinite(parsed.warnAt) && parsed.warnAt >= 1 && parsed.warnAt <= 100
        ? Math.round(parsed.warnAt)
        : 50
      const rawDanger = typeof parsed.dangerAt === 'number' && Number.isFinite(parsed.dangerAt) && parsed.dangerAt >= 1 && parsed.dangerAt <= 100
        ? Math.round(parsed.dangerAt)
        : 75
      const cfg = {
        warnAt: rawWarn < rawDanger ? rawWarn : 50,
        dangerAt: rawWarn < rawDanger ? rawDanger : 75,
        alerts: parsed.alerts === true
      }
      if (typeof parsed.windowSize === 'number' && Number.isFinite(parsed.windowSize) && parsed.windowSize >= 8_000 && parsed.windowSize <= 10_000_000) {
        cfg.windowSize = Math.round(parsed.windowSize)
      }
      return cfg
    }
  } catch {}
  return { warnAt: 50, dangerAt: 75, alerts: false }
}

function saveConfig (dataDir, cfg) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const target = path.join(dataDir, 'config.json')
  const tmp = `${target}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(cfg, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
    fs.renameSync(tmp, target)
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
  const [cmd] = argv

  if (cmd === 'set') {
    for (let i = 1; i < argv.length; i++) {
      const flag = argv[i]
      if (flag === '--warn') {
        const n = Number(argv[++i])
        if (!Number.isFinite(n) || n < 1 || n > 100) {
          write('Invalid --warn value: expected a number between 1 and 100.\n')
          return 1
        }
        cfg.warnAt = Math.round(n)
      } else if (flag === '--danger') {
        const n = Number(argv[++i])
        if (!Number.isFinite(n) || n < 1 || n > 100) {
          write('Invalid --danger value: expected a number between 1 and 100.\n')
          return 1
        }
        cfg.dangerAt = Math.round(n)
      } else if (flag === '--window') {
        const n = Number(argv[++i])
        if (!Number.isFinite(n) || n < 8_000 || n > 10_000_000) {
          write('Invalid --window value: expected a number between 8000 and 10000000.\n')
          return 1
        }
        cfg.windowSize = Math.round(n)
      } else if (flag === '--alerts') {
        const val = String(argv[++i] || '').toLowerCase()
        if (val !== 'on' && val !== 'off') {
          write('Invalid --alerts value: expected on or off.\n')
          return 1
        }
        cfg.alerts = val === 'on'
      } else {
        write(`Unknown option: ${stripCtrl(flag)}\n`)
        return 1
      }
    }
    if (cfg.warnAt >= cfg.dangerAt) {
      write(`Invalid thresholds: --warn (${cfg.warnAt}%) must be lower than --danger (${cfg.dangerAt}%).\n`)
      return 1
    }
    saveConfig(dataDir, cfg)
  } else if (cmd && cmd !== 'status') {
    write(`Unknown subcommand: ${stripCtrl(cmd)}. Usage: status | set [--warn <1-100>] [--danger <1-100>] [--window <tokens>] [--alerts on|off]\n`)
    return 1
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
