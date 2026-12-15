#!/usr/bin/env node
/**
 * Self-contained version checker and background auto-updater for better-agy.
 * Lives in lib/ so it is copied to ~/.gemini/antigravity-cli/better-agy/updater.mjs
 * and continues working even after zero-clone `curl | sh` installs.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { resolvePaths } from './paths.mjs'
import { listInstalledPlugins } from './plugins.mjs'

export const DEFAULT_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000 // 6 hours
export const DEFAULT_REPO_URL = 'https://github.com/Zobber/better-agy.git'
export const DEFAULT_RAW_BASE_URL = 'https://raw.githubusercontent.com/Zobber/better-agy/main'
export const DEFAULT_REF = 'main'

const LOCK_TTL_MS = 5 * 60 * 1000
const FETCH_TIMEOUT_MS = 8000
const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)/
const SAFE_REF_RE = /^[A-Za-z0-9._/-]{1,128}$/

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

function copyDirRecursive (src, dest) {
  fs.mkdirSync(dest, { recursive: true })
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name)
    const d = path.join(dest, entry.name)
    if (entry.isDirectory()) copyDirRecursive(s, d)
    else fs.copyFileSync(s, d)
  }
}

function parseSemver (version) {
  const m = String(version || '').trim().match(SEMVER_RE)
  if (!m) return null
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

/**
 * Compare two semver strings (MAJOR.MINOR.PATCH). Returns 1 if a > b, -1 if a < b, 0 if equal or unparseable.
 * @param {string} a
 * @param {string} b
 */
export function compareSemver (a, b) {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (!pa || !pb) return 0
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1
  }
  return 0
}

/** Validate remote repo/raw URLs and git ref strictly (HTTPS-only, no leading dash or traversal). */
export function validateRemoteConfig (cfg, { allowLocalRepo = false } = {}) {
  const ref = String(cfg?.ref || '')
  if (!SAFE_REF_RE.test(ref) || ref.startsWith('-') || ref.includes('..')) return false

  const rawBase = String(cfg?.rawBaseUrl || '')
  if (!rawBase.startsWith('https://') || rawBase.startsWith('-')) return false

  const repoUrl = String(cfg?.repoUrl || '')
  if (!repoUrl || repoUrl.startsWith('-')) return false
  if (!allowLocalRepo && !repoUrl.startsWith('https://')) return false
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

/** Load persisted update config with secure defaults (autoUpdate=true, 6h interval). */
export function loadUpdateConfig (options = {}) {
  const env = options.env ?? process.env
  const saved = readJsonSafe(configPath(env), {}) || {}
  return {
    autoUpdate: typeof saved.autoUpdate === 'boolean' ? saved.autoUpdate : true,
    intervalMs: typeof saved.intervalMs === 'number' && saved.intervalMs >= 60_000
      ? saved.intervalMs
      : DEFAULT_CHECK_INTERVAL_MS,
    repoUrl: typeof saved.repoUrl === 'string' && saved.repoUrl ? saved.repoUrl : DEFAULT_REPO_URL,
    rawBaseUrl: typeof saved.rawBaseUrl === 'string' && saved.rawBaseUrl ? saved.rawBaseUrl : DEFAULT_RAW_BASE_URL,
    ref: typeof saved.ref === 'string' && saved.ref ? saved.ref : DEFAULT_REF
  }
}

/** Persist update config atomically with mode 0600. */
export function saveUpdateConfig (patch, options = {}) {
  const env = options.env ?? process.env
  const next = { ...loadUpdateConfig({ env }), ...(patch || {}) }
  writeJsonAtomic(configPath(env), next)
  return next
}

/** Load last check/update state from ~/.gemini/antigravity-cli/better-agy/update-state.json. */
export function loadUpdateState (options = {}) {
  const env = options.env ?? process.env
  const saved = readJsonSafe(statePath(env), {}) || {}
  return {
    installedVersion: typeof saved.installedVersion === 'string' ? saved.installedVersion : '0.0.0',
    latestVersion: typeof saved.latestVersion === 'string' ? saved.latestVersion : null,
    lastCheckedAt: typeof saved.lastCheckedAt === 'number' ? saved.lastCheckedAt : 0,
    lastUpdatedAt: typeof saved.lastUpdatedAt === 'number' ? saved.lastUpdatedAt : null,
    updatedPlugins: Array.isArray(saved.updatedPlugins) ? saved.updatedPlugins : [],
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

function isLockActive (filePath, now) {
  try {
    const stat = fs.statSync(filePath)
    return now - stat.mtimeMs < LOCK_TTL_MS
  } catch {
    return false
  }
}

function acquireLock (filePath, now = Date.now()) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  if (isLockActive(filePath, now)) return false
  try {
    fs.rmSync(filePath, { force: true })
    const fd = fs.openSync(filePath, 'wx', 0o600)
    fs.writeSync(fd, `${process.pid}\n`)
    fs.closeSync(fd)
    return true
  } catch {
    return false
  }
}

function releaseLock (filePath) {
  try {
    fs.rmSync(filePath, { force: true })
  } catch {
    // Ignore cleanup errors.
  }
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
  const state = loadUpdateState({ env })
  if (now - state.lastCheckedAt < cfg.intervalMs) return false
  if (isLockActive(lockPath(env), now)) return false
  return true
}

/** Spawn updater.mjs --background detached so statusLine returns immediately (<5ms). */
export function scheduleBackgroundUpdate (options = {}) {
  const env = options.env ?? process.env
  const betterAgyDir = options.betterAgyDir ?? resolvePaths(env).betterAgyDir
  if (!shouldScheduleBackgroundCheck({ env })) return false

  const script = path.join(betterAgyDir, 'updater.mjs')
  if (!fs.existsSync(script)) return false

  try {
    const child = spawn(process.execPath, [script, '--background'], {
      detached: true,
      stdio: 'ignore',
      env
    })
    child.on('error', () => {})
    child.unref()
    return true
  } catch {
    return false
  }
}

async function fetchJson (url, fetchImpl) {
  const res = await fetchImpl(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { Accept: 'application/json', 'User-Agent': 'better-agy-updater' }
  })
  if (!res || !res.ok) {
    throw new Error(`HTTP ${res?.status ?? 'ERR'} fetching ${url}`)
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
  const cfg = loadUpdateConfig({ env })
  const state = loadUpdateState({ env })
  const rawBase = (options.rawBaseUrlOverride ?? cfg.rawBaseUrl).replace(/\/+$/, '')

  if (!validateRemoteConfig({ ...cfg, rawBaseUrl: rawBase }, { allowLocalRepo: Boolean(options.allowLocalRepo) })) {
    return { ok: false, error: 'Invalid remote update configuration (HTTPS and safe ref required).' }
  }

  try {
    const [remotePkg, remoteMkt] = await Promise.all([
      fetchJson(`${rawBase}/package.json`, fetchImpl),
      fetchJson(`${rawBase}/marketplace.json`, fetchImpl)
    ])

    const latestVersion = typeof remotePkg?.version === 'string' && parseSemver(remotePkg.version)
      ? remotePkg.version
      : null
    const catalogPlugins = Array.isArray(remoteMkt?.plugins) ? remoteMkt.plugins : []
    if (!latestVersion || catalogPlugins.length === 0) {
      throw new Error('Remote manifest missing version or plugin catalog.')
    }

    const installed = new Map(listInstalledPlugins({ env }).map(p => [p.name, p]))
    const currentVersion = options.currentVersion ?? state.installedVersion
    const outdatedPlugins = []

    for (const entry of catalogPlugins) {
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
  const res = spawnSync('agy', ['plugin', 'install', absDir], { stdio: 'ignore', env })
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
    rawBaseUrlOverride: options.rawBaseUrlOverride,
    currentVersion: options.currentVersion,
    allowLocalRepo,
    now: options.now
  })
  if (!check.ok) return { ok: false, updated: false, error: check.error }
  if (!check.updateAvailable && !options.force) {
    return { ok: true, updated: false, currentVersion: check.currentVersion, latestVersion: check.latestVersion }
  }

  const paths = resolvePaths(env)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'better-agy-update-'))
  fs.chmodSync(tmpDir, 0o700)
  const cloneDir = path.join(tmpDir, 'repo')

  try {
    const clone = spawnSync('git', ['clone', '--depth', '1', '--branch', ref, '--', repoUrl, cloneDir], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    })
    if (clone.status !== 0) {
      throw new Error(`git clone failed: ${(clone.stderr || '').trim() || `exit ${clone.status}`}`)
    }

    const clonedPkg = readJsonSafe(path.join(cloneDir, 'package.json'))
    const clonedMkt = readJsonSafe(path.join(cloneDir, 'marketplace.json'))
    if (!clonedPkg?.version || !Array.isArray(clonedMkt?.plugins)) {
      throw new Error('Cloned repository has invalid package.json or marketplace.json.')
    }

    const realCloneRoot = fs.realpathSync(cloneDir)
    const installedNames = new Set(listInstalledPlugins({ env }).map(p => p.name))
    const installPlugin = options.installPlugin ?? (dir => defaultInstallPlugin(dir, env))
    const updatedPlugins = []

    // Update only the better-agy plugins already installed by this user.
    for (const entry of clonedMkt.plugins) {
      if (!installedNames.has(entry.name)) continue
      const targetDir = path.resolve(cloneDir, String(entry.source || ''))
      const realTarget = fs.realpathSync(targetDir)
      const rel = path.relative(realCloneRoot, realTarget)
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new Error(`Refused plugin path outside repository: ${entry.source}`)
      }
      const manifest = readJsonSafe(path.join(realTarget, 'plugin.json'))
      if (!manifest || manifest.name !== entry.name || manifest.version !== entry.version) {
        throw new Error(`Plugin manifest mismatch for ${entry.name}`)
      }
      const code = installPlugin(realTarget)
      if (code !== 0) {
        throw new Error(`Failed updating plugin ${entry.name} (exit ${code})`)
      }
      updatedPlugins.push(entry.name)
    }

    // Refresh persistent runtime lib/ (preserving backup-settings.json and update-*.json).
    const clonedLib = path.join(cloneDir, 'lib')
    if (fs.existsSync(clonedLib)) {
      copyDirRecursive(clonedLib, paths.betterAgyDir)
      for (const binName of ['statusline.mjs', 'title.mjs', 'updater.mjs']) {
        const binPath = path.join(paths.betterAgyDir, binName)
        if (fs.existsSync(binPath)) fs.chmodSync(binPath, 0o755)
      }
    }

    const now = options.now ?? Date.now()
    saveUpdateState({
      installedVersion: clonedPkg.version,
      latestVersion: clonedPkg.version,
      lastCheckedAt: now,
      lastUpdatedAt: now,
      updatedPlugins,
      restartRequired: true,
      lastError: null
    }, { env })

    return {
      ok: true,
      updated: true,
      latestVersion: clonedPkg.version,
      updatedPlugins
    }
  } catch (err) {
    saveUpdateState({ lastError: err.message }, { env })
    return { ok: false, updated: false, error: err.message }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

/** Background worker entrypoint guarded by atomic lockfile. */
export async function runBackgroundWorker (options = {}) {
  const env = options.env ?? process.env
  if (env.BETTER_AGY_AUTO_UPDATE === '0' || env.BETTER_AGY_NO_UPDATE_CHECK === '1') return { skipped: true }

  const lock = lockPath(env)
  if (!acquireLock(lock)) return { skipped: true }

  try {
    const cfg = loadUpdateConfig({ env })
    if (cfg.autoUpdate) {
      return await performUpdate({ env })
    }
    return await checkForUpdates({ env })
  } finally {
    releaseLock(lock)
  }
}

function isDirectRun () {
  try {
    return fs.realpathSync(process.argv[1] || '') === fs.realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isDirectRun()) {
  const [cmd, arg] = process.argv.slice(2)
  ;(async () => {
    if (cmd === '--background') {
      await runBackgroundWorker()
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
      const cfg = loadUpdateConfig()
      const st = loadUpdateState()
      process.stdout.write(`auto-update: ${cfg.autoUpdate ? 'on' : 'off'} · interval=${Math.round(cfg.intervalMs / 3600000)}h · installed=v${st.installedVersion} · latest=${st.latestVersion ? `v${st.latestVersion}` : 'unknown'}\n`)
      process.exit(0)
    }
    process.stdout.write('Usage: updater.mjs check | update [--force] | autoupdate [on|off|status]\n')
    process.exit(0)
  })().catch(err => {
    if (cmd !== '--background') process.stderr.write(`Error: ${err.message}\n`)
    process.exit(cmd === '--background' ? 0 : 1)
  })
}
