#!/usr/bin/env node
/**
 * Non-blocking background quota refresher for sub-meter.
 * Periodically invokes `agy usage --json` (every 2 minutes while active) in a detached worker
 * and caches fresh buckets in plugin_data/sub-meter/quota-cache.json (0600) so the statusLine
 * stays up to date even when agy-cli's in-memory quota snapshot is stale.
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { resolvePaths } from './paths.mjs'

export const DEFAULT_QUOTA_REFRESH_MS = 2 * 60 * 1000 // 2 minutes
const LOCK_TTL_MS = 30 * 1000 // 30 seconds
const USAGE_TIMEOUT_MS = 15_000

function readJsonSafe (filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return fallback
  }
}

function writeJsonAtomic (filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
  fs.renameSync(tmp, filePath)
  fs.chmodSync(filePath, 0o600)
}

function subMeterDir (env) {
  return path.join(resolvePaths(env).pluginDataDir, 'sub-meter')
}

function cachePath (env) {
  return path.join(subMeterDir(env), 'quota-cache.json')
}

function lockPath (env) {
  return path.join(subMeterDir(env), 'refresh.lock')
}

function isLockActive (filePath, now) {
  try {
    const stat = fs.statSync(filePath)
    return now - stat.mtimeMs < LOCK_TTL_MS
  } catch {
    return false
  }
}

function tryAcquireLock (filePath, now = Date.now()) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(filePath, 'wx', 0o600)
      fs.writeSync(fd, `${process.pid}\n`)
      fs.closeSync(fd)
      return true
    } catch (err) {
      if (err?.code !== 'EEXIST') return false
      if (attempt === 0 && !isLockActive(filePath, now)) {
        try { fs.rmSync(filePath, { force: true }) } catch {}
        continue
      }
      return false
    }
  }
  return false
}

function releaseLock (filePath) {
  try {
    fs.rmSync(filePath, { force: true })
  } catch {
    // Ignore cleanup errors.
  }
}

/**
 * Parse stdout from `agy usage --json` into the statusLine `quota` bucket map shape.
 * @param {string} raw
 * @returns {Record<string, { remaining_fraction: number, reset_time?: string }> | null}
 */
export function parseAgyUsageJson (raw) {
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

/** Fast synchronous gate deciding whether a detached quota refresh should be scheduled. */
export function shouldScheduleQuotaRefresh (options = {}) {
  const env = options.env ?? process.env
  const now = options.now ?? Date.now()
  if (env.BETTER_AGY_NO_QUOTA_REFRESH === '1') return false

  const cached = readJsonSafe(cachePath(env))
  const lastFetched = typeof cached?.fetchedAt === 'number' ? cached.fetchedAt : 0
  if (now - lastFetched < DEFAULT_QUOTA_REFRESH_MS) return false
  if (isLockActive(lockPath(env), now)) return false
  return true
}

/** Spawn quota-refresh.mjs detached after pre-acquiring the atomic lock so statusLine never blocks. */
export function scheduleQuotaRefresh (options = {}) {
  const env = options.env ?? process.env
  const betterAgyDir = options.betterAgyDir ?? resolvePaths(env).betterAgyDir
  if (!shouldScheduleQuotaRefresh({ env })) return false

  const script = path.join(betterAgyDir, 'quota-refresh.mjs')
  if (!fs.existsSync(script)) return false

  const lock = lockPath(env)
  if (!tryAcquireLock(lock)) return false

  try {
    const child = spawn(process.execPath, [script, '--background', '--locked'], {
      detached: true,
      stdio: 'ignore',
      env
    })
    child.on('error', () => { releaseLock(lock) })
    child.unref()
    return true
  } catch {
    releaseLock(lock)
    return false
  }
}

function defaultFetchUsageRaw (childEnv) {
  const res = spawnSync('agy', ['usage', '--json'], {
    encoding: 'utf8',
    timeout: USAGE_TIMEOUT_MS,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'ignore']
  })
  return res.status === 0 ? res.stdout : ''
}

/** Query `agy usage --json` and atomically persist fresh quota buckets into quota-cache.json. */
export function refreshQuotaCache (options = {}) {
  const env = options.env ?? process.env
  const now = options.now ?? Date.now()
  // Anti-recursion env guards prevent `agy usage --json` from triggering nested refreshes/updates.
  const childEnv = {
    ...env,
    BETTER_AGY_NO_QUOTA_REFRESH: '1',
    BETTER_AGY_NO_UPDATE_CHECK: '1'
  }
  const fetchUsageRaw = options.fetchUsageRaw ?? defaultFetchUsageRaw
  const raw = fetchUsageRaw(childEnv)
  const quota = parseAgyUsageJson(raw)
  if (!quota) {
    // Stamp fetchedAt on failure too? Keep prior quota if present so transient errors don't thrash.
    const prev = readJsonSafe(cachePath(env))
    writeJsonAtomic(cachePath(env), { fetchedAt: now, quota: prev?.quota || null })
    return { ok: false, quota: null }
  }
  writeJsonAtomic(cachePath(env), { fetchedAt: now, quota })
  return { ok: true, quota }
}

function isDirectRun () {
  try {
    return fs.realpathSync(process.argv[1] || '') === fs.realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isDirectRun()) {
  const args = process.argv.slice(2)
  const env = process.env
  const lock = lockPath(env)
  let ownsLock = args.includes('--locked')
  try {
    if (env.BETTER_AGY_NO_QUOTA_REFRESH !== '1') {
      if (!ownsLock) ownsLock = tryAcquireLock(lock)
      if (ownsLock) refreshQuotaCache({ env })
    }
  } catch {
    // Always fail open in background worker.
  } finally {
    if (ownsLock) releaseLock(lock)
  }
  process.exit(0)
}
