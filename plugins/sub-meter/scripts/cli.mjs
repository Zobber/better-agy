#!/usr/bin/env node
/**
 * CLI configuration and live-refresh helper for sub-meter (/quota-bar).
 * Persists bucket selection mode (auto | lowest | all) into PLUGIN_DATA/config.json
 * and supports `/quota-bar refresh` via `agy usage --json` into PLUGIN_DATA/quota-cache.json.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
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

function writeJsonAtomic (target, data) {
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const tmp = `${target}.tmp.${process.pid}.${Date.now()}`
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
  fs.renameSync(tmp, target)
  fs.chmodSync(target, 0o600)
}

function saveConfig (dataDir, cfg) {
  writeJsonAtomic(path.join(dataDir, 'config.json'), cfg)
}

function parseUsageJson (raw) {
  let parsed
  try {
    parsed = JSON.parse(String(raw || ''))
  } catch {
    return null
  }
  const groups = parsed?.command?.data?.groups
  if (!Array.isArray(groups)) return null
  const quota = {}
  let count = 0
  for (const group of groups) {
    if (!Array.isArray(group?.buckets)) continue
    for (const b of group.buckets) {
      if (!b || typeof b.id !== 'string' || !b.id) continue
      if (typeof b.remaining_fraction !== 'number' || !Number.isFinite(b.remaining_fraction)) continue
      const entry = { remaining_fraction: b.remaining_fraction }
      if (typeof b.reset_time === 'string' && b.reset_time) entry.reset_time = b.reset_time
      quota[b.id] = entry
      count++
    }
  }
  return count > 0 ? quota : null
}

function defaultFetchUsage () {
  const res = spawnSync('agy', ['usage', '--json'], {
    encoding: 'utf8',
    timeout: 15_000,
    env: { ...process.env, BETTER_AGY_NO_QUOTA_REFRESH: '1', BETTER_AGY_NO_UPDATE_CHECK: '1' },
    stdio: ['ignore', 'pipe', 'ignore']
  })
  return res.status === 0 ? res.stdout : ''
}

/**
 * @param {string[]} argv
 * @param {{ dataDir?: string, write?: (s: string) => void, fetchUsageRaw?: () => string }} [opts]
 */
export function runCli (argv, opts = {}) {
  const dataDir = opts.dataDir || defaultDataDir()
  const write = opts.write || (s => process.stdout.write(s))
  const cfg = loadConfig(dataDir)
  const [cmd, arg] = argv

  if (cmd === 'refresh') {
    const raw = (opts.fetchUsageRaw ?? defaultFetchUsage)()
    const quota = parseUsageJson(raw)
    if (!quota) {
      write('Could not fetch live quota via `agy usage --json`.\n')
      return 1
    }
    writeJsonAtomic(path.join(dataDir, 'quota-cache.json'), { fetchedAt: Date.now(), quota })
    const summary = Object.entries(quota)
      .map(([id, b]) => `${id}: ${Math.round(Math.max(0, Math.min(1, b.remaining_fraction)) * 100)}%`)
      .join(' · ')
    write(`sub-meter synced → ${summary}\n`)
    return 0
  }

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

  write(`sub-meter: mode=${cfg.mode} (shows remaining quota in better-agy statusLine; run \`/quota-bar refresh\` to sync now)\n`)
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
