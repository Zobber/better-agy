#!/usr/bin/env node
/**
 * CLI configuration and live-refresh helper for sub-meter (/quota-bar).
 * Persists bucket selection mode (auto | lowest | all) into PLUGIN_DATA/config.json
 * and supports `/quota-bar refresh` via `agy usage --json` into PLUGIN_DATA/quota-cache.json.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const VALID_MODES = new Set(['auto', 'lowest', 'all'])
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const LOCK_TTL_MS = 30_000

function defaultDataDir () {
  return process.env.PLUGIN_DATA || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'plugin_data', 'sub-meter')
}

function loadConfig (dataDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { mode: VALID_MODES.has(parsed.mode) ? parsed.mode : 'auto' }
    }
  } catch {}
  return { mode: 'auto' }
}

function writeJsonAtomic (target, data) {
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
  const tmp = `${target}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
    fs.renameSync(tmp, target)
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }) } catch {}
    throw err
  }
}

function stripCtrl (text) {
  return String(text ?? '').replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, '')
}

function withRefreshLock (dataDir, fn, onBusy) {
  const lockFile = path.join(dataDir, 'refresh.lock')
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const token = `${process.pid}:${crypto.randomBytes(8).toString('hex')}`
  let acquired = false
  const reclaimGuard = `${lockFile}.reclaiming`
  for (let attempt = 0; attempt < 2; attempt++) {
    let fd = null
    try {
      fd = fs.openSync(lockFile, 'wx', 0o600)
      fs.writeSync(fd, `${token}\n`)
      acquired = true
      break
    } catch (err) {
      if (err?.code !== 'EEXIST') break
      let shouldRetry = false
      try {
        const stat = fs.lstatSync(lockFile)
        if (!stat.isFile()) break
        if (attempt === 0 && Date.now() - stat.mtimeMs >= LOCK_TTL_MS) {
          let guardFd = null
          try {
            guardFd = fs.openSync(reclaimGuard, 'wx', 0o600)
            const stat2 = fs.lstatSync(lockFile)
            if (stat2.isFile() && Date.now() - stat2.mtimeMs >= LOCK_TTL_MS) {
              const reclaim = `${lockFile}.reclaim.${process.pid}.${crypto.randomBytes(4).toString('hex')}`
              fs.renameSync(lockFile, reclaim)
              try { fs.rmSync(reclaim, { force: true }) } catch {}
            }
          } catch (gErr) {
            if (gErr?.code === 'EEXIST') {
              try {
                const gs = fs.lstatSync(reclaimGuard)
                if (Date.now() - gs.mtimeMs >= LOCK_TTL_MS) fs.rmSync(reclaimGuard, { force: true })
              } catch {}
            }
          } finally {
            if (guardFd !== null) {
              try { fs.closeSync(guardFd) } catch {}
              try { fs.rmSync(reclaimGuard, { force: true }) } catch {}
            }
          }
          shouldRetry = true
        }
      } catch {
        shouldRetry = attempt === 0
      }
      if (shouldRetry) continue
      break
    } finally {
      if (fd !== null) {
        try { fs.closeSync(fd) } catch {}
      }
    }
  }
  if (!acquired) return onBusy ? onBusy() : 1
  try {
    return fn()
  } finally {
    try {
      if (fs.readFileSync(lockFile, 'utf8').trim() === token) {
        fs.rmSync(lockFile, { force: true })
      }
    } catch {}
  }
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
  const quota = Object.create(null)
  let count = 0
  for (const group of groups) {
    if (!Array.isArray(group?.buckets)) continue
    for (const b of group.buckets) {
      if (!b || typeof b.id !== 'string' || !b.id || UNSAFE_KEYS.has(b.id)) continue
      const cleanId = stripCtrl(b.id).trim()
      if (!cleanId || UNSAFE_KEYS.has(cleanId)) continue
      if (typeof b.remaining_fraction !== 'number' || !Number.isFinite(b.remaining_fraction)) continue
      const entry = { remaining_fraction: b.remaining_fraction }
      if (typeof b.reset_time === 'string' && b.reset_time) entry.reset_time = b.reset_time
      if (typeof b.reset_in_seconds === 'number' && Number.isFinite(b.reset_in_seconds)) {
        entry.reset_in_seconds = b.reset_in_seconds
      }
      if (b.disabled === true) entry.disabled = true
      quota[cleanId] = entry
      count++
    }
  }
  return count > 0 ? { ...quota } : null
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
    return withRefreshLock(dataDir, () => {
      const raw = (opts.fetchUsageRaw ?? defaultFetchUsage)()
      const now = Date.now()
      const quota = parseUsageJson(raw)
      if (!quota) {
        write('Could not fetch live quota via `agy usage --json`.\n')
        return 1
      }
      writeJsonAtomic(path.join(dataDir, 'quota-cache.json'), { fetchedAt: now, lastAttemptAt: now, quota })
      const summary = Object.entries(quota)
        .filter(([, b]) => b.disabled !== true)
        .map(([id, b]) => `${stripCtrl(id)}: ${Math.round(Math.max(0, Math.min(1, b.remaining_fraction)) * 100)}%`)
        .join(' · ')
      write(`sub-meter synced → ${summary || '(all buckets disabled)'}\n`)
      return 0
    }, () => {
      write('Quota refresh already in progress.\n')
      return 1
    })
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

  if (!cmd || cmd === 'status') {
    write(`sub-meter: mode=${cfg.mode} (shows remaining quota in better-agy statusLine; run \`/quota-bar refresh\` to sync now)\n`)
    return 0
  }

  write(`Unknown subcommand: ${stripCtrl(cmd)}. Usage: status | mode <auto|lowest|all> | refresh\n`)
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
