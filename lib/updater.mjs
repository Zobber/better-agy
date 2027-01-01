#!/usr/bin/env node
/**
 * Non-blocking auto-updater for better-agy.
 * Checks remote package.json + marketplace.json over HTTPS on a configurable interval (default 6h),
 * clones into an isolated temp directory, verifies manifests, and updates ONLY installed plugins + lib/.
 */
import dns from 'node:dns'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'

import {
  acquireLockToken,
  isDirectRun,
  isInsideDir,
  isLockActive,
  PLUGIN_NAME_RE,
  readJsonSafe,
  readPlainObjectSafe,
  releaseLockToken,
  syncRuntimeLibDir,
  writeJsonAtomic
} from './fs-utils.mjs'
import { resolvePaths } from './paths.mjs'
import { listInstalledPlugins } from './plugins.mjs'

export const DEFAULT_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
const DEFAULT_REPO_URL = 'https://github.com/Zobber/better-agy.git'
const DEFAULT_RAW_BASE_URL = 'https://raw.githubusercontent.com/Zobber/better-agy/main'
const DEFAULT_REF = 'main'

const LOCK_TTL_MS = 5 * 60 * 1000
const FETCH_TIMEOUT_MS = 8000
const CLONE_TIMEOUT_MS = 60_000
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024
const MIN_INTERVAL_HOURS = 1
const MAX_INTERVAL_HOURS = 168
const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
const SAFE_REF_RE = /^[A-Za-z0-9._/-]{1,128}$/
const COMMIT_SHA_RE = /^[0-9a-fA-F]{40}$/
const PRIVATE_HOST_RE = /^(localhost|.*\.localhost|0\.\d+\.\d+\.\d+|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|\[?::\]?|\[?::1\]?|\[?::ffff:.*|\[?64:ff9b:.*|\[?f[cd][0-9a-f]{2}:.*|\[?fe[89ab][0-9a-f]:.*|\[?fec0:.*)$/i

function parseSemver (version) {
  const m = String(version || '').trim().match(SEMVER_RE)
  if (!m) return null
  return {
    core: [Number(m[1]), Number(m[2]), Number(m[3])],
    pre: m[4] ? m[4].split('.') : null,
    normalized: `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}${m[4] ? `-${m[4]}` : ''}`
  }
}

/** Validate and normalize a strict SemVer 2.0.0 string (stripping any leading `v`); returns null if invalid. */
export function normalizeSemver (version) {
  return parseSemver(version)?.normalized ?? null
}

/**
 * Compare two SemVer 2.0.0 strings. Returns 1 if a > b, -1 if a < b, 0 if equal or unparseable.
 * @param {string} a
 * @param {string} b
 */
export function compareSemver (a, b) {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (!pa || !pb) return 0
  for (let i = 0; i < 3; i++) {
    if (pa.core[i] !== pb.core[i]) return pa.core[i] > pb.core[i] ? 1 : -1
  }
  if (!pa.pre && !pb.pre) return 0
  if (!pa.pre) return 1
  if (!pb.pre) return -1
  const len = Math.max(pa.pre.length, pb.pre.length)
  for (let i = 0; i < len; i++) {
    if (i >= pa.pre.length) return -1
    if (i >= pb.pre.length) return 1
    const ai = pa.pre[i]
    const bi = pb.pre[i]
    if (ai === bi) continue
    const aNum = /^\d+$/.test(ai)
    const bNum = /^\d+$/.test(bi)
    if (aNum && bNum) return Number(ai) > Number(bi) ? 1 : -1
    if (aNum) return -1
    if (bNum) return 1
    return ai > bi ? 1 : -1
  }
  return 0
}

function isPrivateAddress (address) {
  const host = String(address || '').trim().replace(/\.+$/, '')
  return !host || PRIVATE_HOST_RE.test(host)
}

function isSafeHttpsUrl (raw) {
  if (typeof raw !== 'string' || !raw.startsWith('https://')) return false
  let url
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || !url.hostname) return false
  if (url.username || url.password || url.search || url.hash) return false
  if (isPrivateAddress(url.hostname)) return false
  return true
}

/** Resolve DNS and refuse any hostname that maps to a loopback, RFC1918, CGNAT, or link-local IP. */
export async function assertPublicHost (rawUrl, lookupImpl = dns.promises.lookup) {
  if (!isSafeHttpsUrl(rawUrl)) {
    throw new Error(`Refused unsafe URL: ${rawUrl}`)
  }
  const { hostname } = new URL(rawUrl)
  const records = await lookupImpl(hostname, { all: true })
  const list = Array.isArray(records) ? records : [records]
  if (list.length === 0) {
    throw new Error(`Could not resolve remote host: ${hostname}`)
  }
  for (const rec of list) {
    if (isPrivateAddress(rec?.address)) {
      throw new Error(`Refused private DNS resolution for ${hostname} (${rec?.address || 'unknown'})`)
    }
  }
}

/** Validate remote repo/raw URLs and git ref strictly (HTTPS-only, public host, no flag/traversal). */
export function validateRemoteConfig (cfg, { allowLocalRepo = false } = {}) {
  const ref = String(cfg?.ref || '')
  if (!SAFE_REF_RE.test(ref) || ref.startsWith('-') || ref.includes('..')) return false

  const rawBase = String(cfg?.rawBaseUrl || '')
  if (!isSafeHttpsUrl(rawBase)) return false

  const repoUrl = String(cfg?.repoUrl || '')
  if (!repoUrl || repoUrl.startsWith('-')) return false
  if (!allowLocalRepo && !isSafeHttpsUrl(repoUrl)) return false
  return true
}

function configPath (env) {
  return path.join(resolvePaths(env).betterAgyDir, 'update-config.json')
}

function statePath (env) {
  return path.join(resolvePaths(env).betterAgyDir, 'update-state.json')
}

function lockPath (env) {
  return path.join(resolvePaths(env).betterAgyDir, 'update.lock')
}

/** Load persisted update config with secure defaults (notify-only autoUpdate=false, 6h interval). */
export function loadUpdateConfig (options = {}) {
  const env = options.env ?? process.env
  const saved = readPlainObjectSafe(configPath(env), {})
  const maxIntervalMs = MAX_INTERVAL_HOURS * 60 * 60 * 1000
  const validInterval = typeof saved.intervalMs === 'number' &&
    Number.isFinite(saved.intervalMs) &&
    saved.intervalMs >= 60_000 &&
    saved.intervalMs <= maxIntervalMs
  return {
    autoUpdate: typeof saved.autoUpdate === 'boolean' ? saved.autoUpdate : false,
    intervalMs: validInterval ? saved.intervalMs : DEFAULT_CHECK_INTERVAL_MS,
    repoUrl: typeof saved.repoUrl === 'string' && saved.repoUrl ? saved.repoUrl : DEFAULT_REPO_URL,
    rawBaseUrl: typeof saved.rawBaseUrl === 'string' && saved.rawBaseUrl ? saved.rawBaseUrl : DEFAULT_RAW_BASE_URL,
    ref: typeof saved.ref === 'string' && saved.ref ? saved.ref : DEFAULT_REF
  }
}

/** Persist update config atomically with mode 0600, validating remote fields when supplied. */
export function saveUpdateConfig (patch, options = {}) {
  const env = options.env ?? process.env
  const next = { ...loadUpdateConfig({ env }), ...(patch || {}) }
  if (!validateRemoteConfig(next)) {
    throw new Error('Refused invalid remote update configuration (HTTPS public URL and safe ref required).')
  }
  writeJsonAtomic(configPath(env), next)
  return next
}

/** Load last check/update state from ~/.gemini/antigravity-cli/better-agy/update-state.json. */
export function loadUpdateState (options = {}) {
  const env = options.env ?? process.env
  const saved = readPlainObjectSafe(statePath(env), {})
  return {
    installedVersion: normalizeSemver(saved.installedVersion) ?? '0.0.0',
    latestVersion: normalizeSemver(saved.latestVersion),
    lastCheckedAt: typeof saved.lastCheckedAt === 'number' && Number.isFinite(saved.lastCheckedAt) ? saved.lastCheckedAt : 0,
    lastUpdatedAt: typeof saved.lastUpdatedAt === 'number' && Number.isFinite(saved.lastUpdatedAt) ? saved.lastUpdatedAt : null,
    updatedPlugins: Array.isArray(saved.updatedPlugins) ? saved.updatedPlugins.filter(p => typeof p === 'string' && PLUGIN_NAME_RE.test(p)) : [],
    outdatedPlugins: Array.isArray(saved.outdatedPlugins) ? saved.outdatedPlugins.filter(p => typeof p === 'string' && PLUGIN_NAME_RE.test(p)) : [],
    updatedFromPpid: typeof saved.updatedFromPpid === 'number' && Number.isFinite(saved.updatedFromPpid) ? saved.updatedFromPpid : null,
    restartRequired: Boolean(saved.restartRequired),
    lastError: typeof saved.lastError === 'string' ? saved.lastError : null
  }
}

/** Persist update state atomically with mode 0600. */
export function saveUpdateState (patch, options = {}) {
  const env = options.env ?? process.env
  const next = { ...loadUpdateState({ env }), ...(patch || {}) }
  writeJsonAtomic(statePath(env), next)
  return next
}

/**
 * Atomically acquire an exclusive lockfile via O_EXCL (`wx`).
 * Never removes an active lock; stale locks are reclaimed atomically via rename.
 */
export function tryAcquireLock (filePath, now = Date.now()) {
  return acquireLockToken(filePath, LOCK_TTL_MS, now) !== null
}

/** Release a previously acquired lockfile (verifying token when supplied). */
export function releaseLock (filePath, token = null) {
  releaseLockToken(filePath, token)
}

/** Parse and validate an auto-update check interval in hours (1..168). */
export function parseIntervalHours (raw) {
  const n = Number(raw)
  if (!Number.isInteger(n) || n < MIN_INTERVAL_HOURS || n > MAX_INTERVAL_HOURS) return null
  return n
}

/**
 * Fast, synchronous gate called from statusLine to decide whether a detached background
 * check should be spawned. Never blocks on network.
 */
export function shouldScheduleBackgroundCheck (options = {}) {
  const env = options.env ?? process.env
  const now = options.now ?? Date.now()
  if (env.BETTER_AGY_AUTO_UPDATE === '0' || env.BETTER_AGY_NO_UPDATE_CHECK === '1') return false

  const cfg = loadUpdateConfig({ env })
  const state = options.updateState ?? loadUpdateState({ env })
  if (state.lastCheckedAt <= now && now - state.lastCheckedAt < cfg.intervalMs) return false
  if (isLockActive(lockPath(env), LOCK_TTL_MS, now)) return false
  return true
}

/** Spawn updater.mjs --background detached after pre-acquiring a token-owned atomic lock. */
export function scheduleBackgroundUpdate (options = {}) {
  const env = options.env ?? process.env
  const now = options.now ?? Date.now()
  const betterAgyDir = options.betterAgyDir ?? resolvePaths(env).betterAgyDir
  if (!shouldScheduleBackgroundCheck({ env, now, updateState: options.updateState })) return false

  const script = path.join(betterAgyDir, 'updater.mjs')
  if (!fs.existsSync(script)) return false

  const lock = lockPath(env)
  const token = acquireLockToken(lock, LOCK_TTL_MS, now)
  if (!token) return false

  try {
    const ppid = typeof process.ppid === 'number' ? String(process.ppid) : ''
    const args = [script, '--background', '--locked']
    if (ppid) args.push('--parent-pid', ppid)
    // Pass lock ownership token via env rather than argv so it is not exposed in process listings.
    const child = spawn(process.execPath, args, {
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

const MAX_REDIRECTS = 3

async function fetchJson (url, fetchImpl, lookupImpl) {
  let currentUrl = url
  let res
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS)
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (lookupImpl) {
      await assertPublicHost(currentUrl, lookupImpl)
    }
    res = await fetchImpl(currentUrl, {
      redirect: 'manual',
      signal,
      headers: { Accept: 'application/json', 'User-Agent': 'better-agy-updater' }
    })
    if (res && res.status >= 300 && res.status < 400) {
      const location = res.headers?.get?.('location')
      try { await res.body?.cancel?.() } catch {}
      if (!location || hop === MAX_REDIRECTS) {
        throw new Error(`Refused redirect response (${res.status}) from ${currentUrl}`)
      }
      const nextUrl = new URL(location, currentUrl).toString()
      if (!isSafeHttpsUrl(nextUrl)) {
        throw new Error(`Refused unsafe redirect target: ${nextUrl}`)
      }
      currentUrl = nextUrl
      continue
    }
    break
  }
  if (!res || !res.ok) {
    try { await res?.body?.cancel?.() } catch {}
    throw new Error(`HTTP ${res?.status ?? 'ERR'} fetching ${currentUrl}`)
  }
  if (typeof res.url === 'string' && res.url && !isSafeHttpsUrl(res.url)) {
    try { await res.body?.cancel?.() } catch {}
    throw new Error(`Refused unsafe redirect target: ${res.url}`)
  }
  const contentLen = Number(res.headers?.get?.('content-length'))
  if (Number.isFinite(contentLen) && contentLen > MAX_MANIFEST_BYTES) {
    try { await res.body?.cancel?.() } catch {}
    throw new Error(`Remote manifest exceeded ${MAX_MANIFEST_BYTES} byte safety cap.`)
  }
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader()
    const chunks = []
    let total = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_MANIFEST_BYTES) {
        try { await reader.cancel() } catch {}
        throw new Error(`Remote manifest exceeded ${MAX_MANIFEST_BYTES} byte safety cap.`)
      }
      chunks.push(Buffer.from(value))
    }
    return JSON.parse(Buffer.concat(chunks, total).toString('utf8'))
  }
  if (typeof res.text === 'function') {
    const text = await res.text()
    if (Buffer.byteLength(text, 'utf8') > MAX_MANIFEST_BYTES) {
      throw new Error(`Remote manifest exceeded ${MAX_MANIFEST_BYTES} byte safety cap.`)
    }
    return JSON.parse(text)
  }
  return res.json()
}

/**
 * Fetch remote package.json and marketplace.json over HTTPS and detect whether the core
 * runtime or any currently installed better-agy plugin has a newer semver release.
 */
export async function checkForUpdates (options = {}) {
  const env = options.env ?? process.env
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const lookupImpl = options.lookupImpl ?? (options.fetchImpl ? null : dns.promises.lookup)
  const cfg = loadUpdateConfig({ env })
  const state = loadUpdateState({ env })
  const rawBase = (options.rawBaseUrlOverride ?? cfg.rawBaseUrl).replace(/\/+$/, '')

  if (!validateRemoteConfig({ ...cfg, rawBaseUrl: rawBase }, { allowLocalRepo: Boolean(options.allowLocalRepo) })) {
    return { ok: false, error: 'Invalid remote update configuration (HTTPS and safe ref required).' }
  }

  try {
    const [remotePkg, remoteMkt] = await Promise.all([
      fetchJson(`${rawBase}/package.json`, fetchImpl, lookupImpl),
      fetchJson(`${rawBase}/marketplace.json`, fetchImpl, lookupImpl)
    ])

    const latestVersion = normalizeSemver(remotePkg?.version)
    const catalogPlugins = Array.isArray(remoteMkt?.plugins) ? remoteMkt.plugins : []
    if (!latestVersion || catalogPlugins.length === 0) {
      throw new Error('Remote manifest missing valid semver version or plugin catalog.')
    }

    const installed = new Map(listInstalledPlugins({ env }).map(p => [p.name, p]))
    const currentVersion = normalizeSemver(options.currentVersion ?? state.installedVersion) ?? '0.0.0'
    const outdatedPlugins = []

    for (const entry of catalogPlugins) {
      if (typeof entry?.name !== 'string' || !PLUGIN_NAME_RE.test(entry.name)) continue
      const local = installed.get(entry.name)
      if (!local) continue
      if (compareSemver(entry.version, local.version) > 0) {
        outdatedPlugins.push(entry.name)
      }
    }

    const runtimeOutdated = currentVersion !== '0.0.0'
      ? compareSemver(latestVersion, currentVersion) > 0
      : outdatedPlugins.length > 0

    const updateAvailable = runtimeOutdated || outdatedPlugins.length > 0
    const now = options.now ?? Date.now()

    saveUpdateState({
      latestVersion,
      outdatedPlugins,
      lastCheckedAt: now,
      lastError: null
    }, { env })

    return {
      ok: true,
      currentVersion,
      latestVersion,
      runtimeOutdated,
      outdatedPlugins,
      updateAvailable,
      catalogNames: catalogPlugins.map(p => p.name)
    }
  } catch (err) {
    saveUpdateState({
      lastCheckedAt: options.now ?? Date.now(),
      lastError: err.message
    }, { env })
    return { ok: false, error: err.message }
  }
}

function defaultInstallPlugin (absDir, env) {
  const childEnv = {
    ...env,
    BETTER_AGY_NO_UPDATE_CHECK: '1',
    BETTER_AGY_NO_QUOTA_REFRESH: '1'
  }
  const res = spawnSync('agy', ['plugin', 'install', absDir], {
    stdio: 'ignore',
    timeout: CLONE_TIMEOUT_MS,
    env: childEnv
  })
  return res.status ?? 1
}

/**
 * Check remote manifests and, if an update is available (or forced), clone the repository
 * into an isolated temporary directory, verify plugin manifests, update ONLY currently
 * installed better-agy plugins + runtime lib/, and persist updated state.
 */
export async function performUpdate (options = {}) {
  const env = options.env ?? process.env
  const cfg = loadUpdateConfig({ env })
  const repoUrl = options.repoUrlOverride ?? cfg.repoUrl
  const ref = options.refOverride ?? cfg.ref
  const allowLocalRepo = Boolean(options.allowLocalRepo)

  if (!validateRemoteConfig({ ...cfg, repoUrl, ref }, { allowLocalRepo })) {
    return { ok: false, updated: false, error: 'Refused unsafe remote URL or ref.' }
  }

  const check = await checkForUpdates({
    env,
    fetchImpl: options.fetchImpl,
    lookupImpl: options.lookupImpl,
    rawBaseUrlOverride: options.rawBaseUrlOverride,
    currentVersion: options.currentVersion,
    allowLocalRepo,
    now: options.now
  })
  if (!check.ok) return { ok: false, updated: false, error: check.error }
  if (!check.updateAvailable && !options.force) {
    return { ok: true, updated: false, currentVersion: check.currentVersion, latestVersion: check.latestVersion }
  }

  if (!allowLocalRepo) {
    try {
      await assertPublicHost(repoUrl, options.lookupImpl ?? dns.promises.lookup)
    } catch (err) {
      saveUpdateState({ lastError: err.message }, { env })
      return { ok: false, updated: false, error: err.message }
    }
  }

  const paths = resolvePaths(env)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'better-agy-update-'))
  const cloneDir = path.join(tmpDir, 'repo')

  try {
    // Disable hooks, symlinks, fsmonitor, submodules, redirects, and non-HTTPS protocols.
    const safeOpts = [
      '-c', 'core.hooksPath=/dev/null',
      '-c', 'core.symlinks=false',
      '-c', 'core.fsmonitor=false',
      '-c', 'submodule.recurse=false',
      '-c', 'protocol.allow=never',
      '-c', 'http.followRedirects=false'
    ]
    if (allowLocalRepo) {
      safeOpts.push('-c', 'protocol.file.allow=always', '-c', 'protocol.https.allow=always')
    } else {
      safeOpts.push('-c', 'protocol.https.allow=always')
    }

    const gitEnv = { ...env, GIT_TERMINAL_PROMPT: '0' }
    if (COMMIT_SHA_RE.test(ref)) {
      fs.mkdirSync(cloneDir, { recursive: true, mode: 0o700 })
      const steps = [
        ['init', '-q'],
        [...safeOpts, 'fetch', '--depth', '1', '--', repoUrl, ref],
        [...safeOpts, 'checkout', '-q', 'FETCH_HEAD']
      ]
      for (const stepArgs of steps) {
        const res = spawnSync('git', stepArgs, {
          cwd: cloneDir,
          encoding: 'utf8',
          timeout: CLONE_TIMEOUT_MS,
          env: gitEnv,
          stdio: ['ignore', 'pipe', 'pipe']
        })
        if (res.status !== 0) {
          const detail = (res.stderr || '').trim() || res.error?.message || `exit ${res.status}`
          throw new Error(`git fetch (${ref}) failed: ${detail}`)
        }
      }
    } else {
      const cloneArgs = ['clone', ...safeOpts, '--depth', '1', '--branch', ref, '--', repoUrl, cloneDir]
      const clone = spawnSync('git', cloneArgs, {
        encoding: 'utf8',
        timeout: CLONE_TIMEOUT_MS,
        env: gitEnv,
        stdio: ['ignore', 'pipe', 'pipe']
      })
      if (clone.status !== 0) {
        const detail = (clone.stderr || '').trim() || clone.error?.message || `exit ${clone.status}`
        throw new Error(`git clone failed: ${detail}`)
      }
    }

    const clonedPkg = readJsonSafe(path.join(cloneDir, 'package.json'))
    const clonedMkt = readJsonSafe(path.join(cloneDir, 'marketplace.json'))
    const clonedVersion = normalizeSemver(clonedPkg?.version)
    if (!clonedVersion || !Array.isArray(clonedMkt?.plugins)) {
      throw new Error('Cloned repository has invalid package.json or marketplace.json.')
    }
    if (clonedVersion !== check.latestVersion) {
      throw new Error(`Cloned version (${clonedVersion}) does not match expected manifest version (${check.latestVersion}).`)
    }
    if (!options.force && check.currentVersion !== '0.0.0' && compareSemver(clonedVersion, check.currentVersion) < 0) {
      throw new Error(`Refused version downgrade from ${check.currentVersion} to ${clonedVersion}.`)
    }

    const realCloneRoot = fs.realpathSync(cloneDir)
    const installedMap = new Map(listInstalledPlugins({ env }).map(p => [p.name, p]))
    const installPlugin = options.installPlugin ?? (dir => defaultInstallPlugin(dir, env))
    const seenNames = new Set()
    const pluginsToInstall = []

    // Validate all target plugins before mutating any installed plugin.
    for (const entry of clonedMkt.plugins) {
      if (typeof entry?.name !== 'string' || !PLUGIN_NAME_RE.test(entry.name)) continue
      if (seenNames.has(entry.name)) continue
      seenNames.add(entry.name)
      const local = installedMap.get(entry.name)
      if (!local) continue
      if (!options.force && compareSemver(entry.version, local.version) <= 0) continue

      const targetDir = path.resolve(cloneDir, String(entry.source || ''))
      const realTarget = fs.realpathSync(targetDir)
      if (!isInsideDir(realCloneRoot, realTarget) || realTarget === realCloneRoot) {
        throw new Error(`Refused plugin path outside repository: ${entry.source}`)
      }
      const manifest = readJsonSafe(path.join(realTarget, 'plugin.json'))
      if (!manifest || manifest.name !== entry.name || manifest.version !== entry.version) {
        throw new Error(`Plugin manifest mismatch for ${entry.name}`)
      }
      pluginsToInstall.push({ name: entry.name, dir: realTarget })
    }

    const updatedPlugins = []
    const lock = lockPath(env)
    for (const target of pluginsToInstall) {
      // Refresh active lock mtime before each plugin install so long updates never expire LOCK_TTL_MS.
      try {
        const ts = new Date()
        fs.utimesSync(lock, ts, ts)
      } catch {}
      const code = installPlugin(target.dir)
      if (code !== 0) {
        throw new Error(`Failed updating plugin ${target.name} (exit ${code})`)
      }
      updatedPlugins.push(target.name)
    }

    const clonedLib = path.join(cloneDir, 'lib')
    if (fs.existsSync(clonedLib)) {
      syncRuntimeLibDir(clonedLib, paths.betterAgyDir, realCloneRoot)
    }

    const now = options.now ?? Date.now()
    const updatedFromPpid = typeof options.parentPpid === 'number' && Number.isFinite(options.parentPpid)
      ? options.parentPpid
      : null
    saveUpdateState({
      installedVersion: clonedVersion,
      latestVersion: clonedVersion,
      lastCheckedAt: now,
      lastUpdatedAt: now,
      updatedPlugins,
      outdatedPlugins: [],
      updatedFromPpid,
      restartRequired: true,
      lastError: null
    }, { env })

    return {
      ok: true,
      updated: true,
      latestVersion: clonedVersion,
      updatedPlugins
    }
  } catch (err) {
    saveUpdateState({ lastError: err.message }, { env })
    return { ok: false, updated: false, error: err.message }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

/** Background worker entrypoint guarded by token-owned atomic lockfile. */
export async function runBackgroundWorker (options = {}) {
  const env = options.env ?? process.env
  const lock = lockPath(env)
  const preLocked = Boolean(options.preLocked)
  let token = typeof options.lockToken === 'string' && options.lockToken ? options.lockToken : null

  // Refuse --locked without an ownership token so a caller can never unlink another worker's lock.
  if (preLocked && !token) return { skipped: true }

  if (env.BETTER_AGY_AUTO_UPDATE === '0' || env.BETTER_AGY_NO_UPDATE_CHECK === '1') {
    if (preLocked) releaseLockToken(lock, token)
    return { skipped: true }
  }

  if (!preLocked) {
    token = acquireLockToken(lock, LOCK_TTL_MS)
    if (!token) return { skipped: true }
  }

  try {
    const cfg = loadUpdateConfig({ env })
    if (cfg.autoUpdate) {
      return await performUpdate({ env, parentPpid: options.parentPpid })
    }
    return await checkForUpdates({ env })
  } finally {
    releaseLockToken(lock, token)
  }
}

if (isDirectRun(import.meta.url)) {
  const args = process.argv.slice(2)
  const [cmd, arg, arg2] = args
  ;(async () => {
    if (cmd === '--background') {
      const preLocked = args.includes('--locked')
      const ppidIdx = args.indexOf('--parent-pid')
      const parentPpid = ppidIdx >= 0 ? Number(args[ppidIdx + 1]) : null
      const envToken = typeof process.env.BETTER_AGY_LOCK_TOKEN === 'string' && process.env.BETTER_AGY_LOCK_TOKEN
        ? process.env.BETTER_AGY_LOCK_TOKEN
        : null
      delete process.env.BETTER_AGY_LOCK_TOKEN
      const tokIdx = args.indexOf('--lock-token')
      const lockToken = envToken ?? (tokIdx >= 0 ? args[tokIdx + 1] : null)
      await runBackgroundWorker({
        preLocked,
        lockToken,
        parentPpid: Number.isFinite(parentPpid) ? parentPpid : null
      })
      process.exit(0)
    }
    if (cmd === 'check') {
      const res = await checkForUpdates()
      if (!res.ok) {
        process.stderr.write(`Update check failed: ${res.error}\n`)
        process.exit(1)
      }
      if (res.updateAvailable) {
        process.stdout.write(`Update available: v${res.latestVersion} (current: v${res.currentVersion})\n`)
      } else {
        process.stdout.write(`better-agy is up to date (v${res.latestVersion}).\n`)
      }
      process.exit(0)
    }
    if (cmd === 'update') {
      const res = await performUpdate({ force: arg === '--force' })
      if (!res.ok) {
        process.stderr.write(`Update failed: ${res.error}\n`)
        process.exit(1)
      }
      if (res.updated) {
        process.stdout.write(`Updated better-agy to v${res.latestVersion} (${res.updatedPlugins.length} plugin(s)). Restart agy to reload.\n`)
      } else {
        process.stdout.write(`better-agy is already up to date (v${res.latestVersion}).\n`)
      }
      process.exit(0)
    }
    if (cmd === 'autoupdate') {
      if (arg === 'on' || arg === 'off') {
        const cfg = saveUpdateConfig({ autoUpdate: arg === 'on' })
        process.stdout.write(`better-agy auto-update ${cfg.autoUpdate ? 'enabled' : 'disabled'}.\n`)
        process.exit(0)
      }
      if (arg === 'interval') {
        const hours = parseIntervalHours(arg2)
        if (!hours) {
          process.stderr.write(`Interval must be a whole number of hours between ${MIN_INTERVAL_HOURS} and ${MAX_INTERVAL_HOURS}.\n`)
          process.exit(1)
        }
        saveUpdateConfig({ intervalMs: hours * 60 * 60 * 1000 })
        process.stdout.write(`better-agy update check interval set to ${hours}h.\n`)
        process.exit(0)
      }
      if (!arg || arg === 'status') {
        const cfg = loadUpdateConfig()
        const st = loadUpdateState()
        process.stdout.write(`auto-update: ${cfg.autoUpdate ? 'on' : 'off'} · interval=${Math.round(cfg.intervalMs / 3600000)}h · installed=v${st.installedVersion} · latest=${st.latestVersion ? `v${st.latestVersion}` : 'unknown'}\n`)
        process.exit(0)
      }
      process.stderr.write(`Unknown autoupdate subcommand: ${arg}\n`)
      process.exit(1)
    }
    process.stdout.write('Usage: updater.mjs check | update [--force] | autoupdate [on|off|status|interval <hours>]\n')
    process.exit(0)
  })().catch(err => {
    if (cmd !== '--background') process.stderr.write(`Error: ${err.message}\n`)
    process.exit(cmd === '--background' ? 0 : 1)
  })
}
