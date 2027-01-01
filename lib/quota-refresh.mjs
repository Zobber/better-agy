#!/usr/bin/env node
/**
 * Non-blocking background quota refresher for sub-meter.
 * Periodically invokes `agy usage --json` in a detached worker and caches fresh buckets
 * in plugin_data/sub-meter/quota-cache.json (0600) so the statusLine stays current.
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'

import {
  acquireLockToken,
  isDirectRun,
  isLockActive,
  isSafeKey,
  readPlainObjectSafe,
  releaseLockToken,
  stripCtrl,
  writeJsonAtomic
} from './fs-utils.mjs'
import { pluginDataPath, resolvePaths } from './paths.mjs'

export const DEFAULT_QUOTA_REFRESH_MS = 2 * 60 * 1000
const LOCK_TTL_MS = 30 * 1000
const USAGE_TIMEOUT_MS = 15_000

function cachePath (env) {
  return path.join(pluginDataPath('sub-meter', env), 'quota-cache.json')
}

function lockPath (env) {
  return path.join(pluginDataPath('sub-meter', env), 'refresh.lock')
}

/**
 * Parse stdout from `agy usage --json` into the statusLine `quota` bucket map shape.
 * @param {string} raw
 * @returns {Record<string, { remaining_fraction: number, reset_time?: string, reset_in_seconds?: number, disabled?: boolean }> | null}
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

  const quota = Object.create(null)
  let count = 0
  for (const group of groups) {
    if (!Array.isArray(group?.buckets)) continue
    for (const b of group.buckets) {
      if (!b || !isSafeKey(b.id)) continue
      const cleanId = stripCtrl(b.id).trim()
      if (!cleanId || !isSafeKey(cleanId)) continue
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

/** Fast synchronous gate deciding whether a detached quota refresh should be scheduled. */
export function shouldScheduleQuotaRefresh (options = {}) {
  const env = options.env ?? process.env
  const now = options.now ?? Date.now()
  if (env.BETTER_AGY_NO_QUOTA_REFRESH === '1') return false

  const cached = options.quotaCache ?? readPlainObjectSafe(cachePath(env), null)
  const lastAttempt = typeof cached?.lastAttemptAt === 'number' && Number.isFinite(cached.lastAttemptAt)
    ? cached.lastAttemptAt
    : (typeof cached?.fetchedAt === 'number' && Number.isFinite(cached.fetchedAt) ? cached.fetchedAt : 0)
  if (lastAttempt <= now + 60_000 && now - lastAttempt < DEFAULT_QUOTA_REFRESH_MS) return false
  if (isLockActive(lockPath(env), LOCK_TTL_MS, now)) return false
  return true
}

/** Spawn quota-refresh.mjs detached after pre-acquiring a token-owned atomic lock. */
export function scheduleQuotaRefresh (options = {}) {
  const env = options.env ?? process.env
  const now = options.now ?? Date.now()
  const betterAgyDir = options.betterAgyDir ?? resolvePaths(env).betterAgyDir
  if (!shouldScheduleQuotaRefresh({ env, now, quotaCache: options.quotaCache })) return false

  const script = path.join(betterAgyDir, 'quota-refresh.mjs')
  if (!fs.existsSync(script)) return false

  const lock = lockPath(env)
  const token = acquireLockToken(lock, LOCK_TTL_MS, now)
  if (!token) return false

  try {
    // Pass lock ownership token via env rather than argv so it is not exposed in process listings.
    const child = spawn(process.execPath, [script, '--background', '--locked'], {
      detached: true,
      stdio: 'ignore',
      env: { ...env, BETTER_AGY_LOCK_TOKEN: token }
    })
    child.on('error', () => { releaseLockToken(lock, token) })
    child.unref()
    return true
  } catch {
    releaseLockToken(lock, token)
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
    // Record lastAttemptAt without bumping fetchedAt so transient errors don't extend stale quota age.
    const prev = readPlainObjectSafe(cachePath(env), null)
    writeJsonAtomic(cachePath(env), {
      fetchedAt: typeof prev?.fetchedAt === 'number' && Number.isFinite(prev.fetchedAt) ? prev.fetchedAt : 0,
      lastAttemptAt: now,
      quota: prev?.quota || null
    })
    return { ok: false, quota: null }
  }
  writeJsonAtomic(cachePath(env), { fetchedAt: now, lastAttemptAt: now, quota })
  return { ok: true, quota }
}

if (isDirectRun(import.meta.url)) {
  const args = process.argv.slice(2)
  const env = process.env
  const lock = lockPath(env)
  const envToken = typeof env.BETTER_AGY_LOCK_TOKEN === 'string' && env.BETTER_AGY_LOCK_TOKEN
    ? env.BETTER_AGY_LOCK_TOKEN
    : null
  delete env.BETTER_AGY_LOCK_TOKEN
  const tokIdx = args.indexOf('--lock-token')
  let token = envToken ?? (tokIdx >= 0 && typeof args[tokIdx + 1] === 'string' && args[tokIdx + 1] ? args[tokIdx + 1] : null)
  // Refuse to adopt --locked without an explicit ownership token so a caller can never unlink another worker's lock.
  let ownsLock = args.includes('--locked') && token !== null
  try {
    if (env.BETTER_AGY_NO_QUOTA_REFRESH !== '1') {
      if (args.includes('--locked') && !ownsLock) process.exit(0)
      if (!ownsLock) {
        token = acquireLockToken(lock, LOCK_TTL_MS)
        ownsLock = token !== null
      }
      if (ownsLock) refreshQuotaCache({ env })
    }
  } catch {
    // Always fail open in background worker.
  } finally {
    if (ownsLock) releaseLockToken(lock, token)
  }
  process.exit(0)
}
