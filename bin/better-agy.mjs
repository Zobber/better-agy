#!/usr/bin/env node
/**
 * better-agy CLI manager: installs plugins via `agy plugin`, wires the composable
 * statusLine and window title safely into ~/.gemini/antigravity-cli/settings.json,
 * validates manifests, and runs environment diagnostics.
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import {
  isDirectRun,
  isInsideDir,
  PLUGIN_NAME_RE,
  readJsonSafe,
  readPlainObjectSafe,
  syncRuntimeLibDir,
  writeJsonAtomic
} from '../lib/fs-utils.mjs'
import { resolvePaths } from '../lib/paths.mjs'
import { listInstalledPlugins } from '../lib/plugins.mjs'
import { renderStatusLine } from '../lib/statusline.mjs'
import { renderTitle } from '../lib/title.mjs'
import {
  checkForUpdates,
  loadUpdateConfig,
  loadUpdateState,
  parseIntervalHours,
  performUpdate,
  saveUpdateConfig,
  saveUpdateState
} from '../lib/updater.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const LIB_SRC = path.join(REPO_ROOT, 'lib')
const MARKETPLACE_PATH = path.join(REPO_ROOT, 'marketplace.json')
const PACKAGE_PATH = path.join(REPO_ROOT, 'package.json')
const INSTALL_FLAGS = new Set(['--statusline', '--with-statusline', '--replace', '--title', '--with-title', '--auto-update', '--no-auto-update'])
const UPDATE_FLAGS = new Set(['--check', '--force'])

/**
 * Strictly read an existing JSON object file; returns {} only when absent (ENOENT).
 * Throws on invalid JSON so we never silently wipe a user's settings.json.
 */
function readSettingsStrict (filePath) {
  let raw
  try {
    raw = fs.readFileSync(filePath, 'utf8')
  } catch (err) {
    if (err && err.code === 'ENOENT') return {}
    throw err
  }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch (err) {
    throw new Error(`Invalid JSON in ${filePath}: ${err.message} (refusing to overwrite)`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid JSON in ${filePath}: expected a top-level object (refusing to overwrite)`)
  }
  return parsed
}

/**
 * Shallow-merge top-level keys into existing agy settings without losing unrelated keys.
 * @param {Record<string, unknown>} existing
 * @param {Record<string, unknown>} patch
 */
export function mergeSettings (existing, patch) {
  return { ...(existing || {}), ...(patch || {}) }
}

function packageVersion () {
  return readPlainObjectSafe(PACKAGE_PATH, { version: '0.0.0' }).version || '0.0.0'
}

function syncRuntimeLib (paths, env) {
  syncRuntimeLibDir(LIB_SRC, paths.betterAgyDir, REPO_ROOT)
  const ver = packageVersion()
  saveUpdateState({ installedVersion: ver, restartRequired: false }, { env })
}

/** Build a cross-platform `node <script>` command using an absolute path (avoids POSIX-only `~` and shell expansion). */
export function formatNodeCommand (scriptPath, platform = process.platform) {
  if (/[\r\n\0]/.test(String(scriptPath || ''))) {
    throw new Error('Refused script path containing control characters.')
  }
  const abs = platform === 'win32' ? path.win32.resolve(String(scriptPath)) : path.resolve(scriptPath)
  if (platform === 'win32') {
    if (/["%!$`]/.test(abs)) {
      throw new Error('Refused Windows script path containing unsafe shell metacharacters (quotes, %, !, $, or backticks).')
    }
    return /[\s'&|;<>()^]/.test(abs) ? `node "${abs}"` : `node ${abs}`
  }
  // Single-quote on POSIX whenever any shell metacharacter (including $, `, \, or spaces) is present.
  return /[^A-Za-z0-9_./:-]/.test(abs) ? `node '${abs.replace(/'/g, "'\\''")}'` : `node ${abs}`
}

const BETTER_AGY_STATUSLINE_RE = /antigravity-cli[\\/]better-agy[\\/]statusline\.mjs/i
const BETTER_AGY_TITLE_RE = /antigravity-cli[\\/]better-agy[\\/]title\.mjs/i

function resolvePluginSourceDir (source) {
  const realRoot = fs.realpathSync(REPO_ROOT)
  const candidate = path.resolve(REPO_ROOT, String(source || ''))
  const realTarget = fs.realpathSync(candidate)
  if (!isInsideDir(realRoot, realTarget) || realTarget === realRoot) {
    throw new Error(`Refused plugin path outside repository: ${source}`)
  }
  return realTarget
}

/**
 * Install the composable better-agy statusLine into ~/.gemini/antigravity-cli/settings.json.
 * Backs up any prior non-better-agy statusLine configuration before updating.
 * @param {{ env?: NodeJS.ProcessEnv, replace?: boolean, skipSync?: boolean }} [options]
 */
export function installStatusLine (options = {}) {
  const paths = resolvePaths(options.env)
  const settings = readSettingsStrict(paths.settingsJson)
  if (!options.skipSync) syncRuntimeLib(paths, options.env)

  const backupPath = path.join(paths.betterAgyDir, 'backup-settings.json')
  const backup = readPlainObjectSafe(backupPath, {})
  let backedUp = false

  if (settings.statusLine && !BETTER_AGY_STATUSLINE_RE.test(String(settings.statusLine.command || ''))) {
    backup.statusLine = settings.statusLine
    writeJsonAtomic(backupPath, backup)
    backedUp = true
  }

  const next = mergeSettings(settings, {
    statusLine: {
      type: 'command',
      command: formatNodeCommand(path.join(paths.betterAgyDir, 'statusline.mjs')),
      enabled: true,
      stack_with_default: !options.replace
    }
  })
  writeJsonAtomic(paths.settingsJson, next)
  return { settingsPath: paths.settingsJson, installedDir: paths.betterAgyDir, backedUp }
}

/**
 * Remove better-agy's statusLine from settings.json and restore any backed-up command.
 * Leaves unrelated custom statusLine configurations untouched if no backup exists.
 * @param {{ env?: NodeJS.ProcessEnv }} [options]
 */
export function uninstallStatusLine (options = {}) {
  const paths = resolvePaths(options.env)
  const backupPath = path.join(paths.betterAgyDir, 'backup-settings.json')
  const backup = readPlainObjectSafe(backupPath, {})
  if (!fs.existsSync(paths.settingsJson) && !backup.statusLine) {
    return { settingsPath: paths.settingsJson, restored: false }
  }
  const settings = readSettingsStrict(paths.settingsJson)
  let restored = false
  let changed = false

  if (backup.statusLine) {
    settings.statusLine = backup.statusLine
    delete backup.statusLine
    writeJsonAtomic(backupPath, backup)
    restored = true
    changed = true
  } else if (BETTER_AGY_STATUSLINE_RE.test(String(settings.statusLine?.command || ''))) {
    delete settings.statusLine
    changed = true
  }
  if (changed) writeJsonAtomic(paths.settingsJson, settings)
  return { settingsPath: paths.settingsJson, restored }
}

/** Install better-agy's dynamic terminal window title script into settings.json. */
export function installTitle (options = {}) {
  const paths = resolvePaths(options.env)
  const settings = readSettingsStrict(paths.settingsJson)
  if (!options.skipSync) syncRuntimeLib(paths, options.env)

  const backupPath = path.join(paths.betterAgyDir, 'backup-settings.json')
  const backup = readPlainObjectSafe(backupPath, {})
  if (settings.title && !BETTER_AGY_TITLE_RE.test(String(settings.title.command || ''))) {
    backup.title = settings.title
    writeJsonAtomic(backupPath, backup)
  }

  const next = mergeSettings(settings, {
    title: {
      type: 'command',
      command: formatNodeCommand(path.join(paths.betterAgyDir, 'title.mjs')),
      enabled: true
    }
  })
  writeJsonAtomic(paths.settingsJson, next)
  return { settingsPath: paths.settingsJson, installedDir: paths.betterAgyDir }
}

/** Remove better-agy's title config from settings.json and restore any prior backup. */
export function uninstallTitle (options = {}) {
  const paths = resolvePaths(options.env)
  const backupPath = path.join(paths.betterAgyDir, 'backup-settings.json')
  const backup = readPlainObjectSafe(backupPath, {})
  if (!fs.existsSync(paths.settingsJson) && !backup.title) {
    return { settingsPath: paths.settingsJson, restored: false }
  }
  const settings = readSettingsStrict(paths.settingsJson)
  let restored = false
  let changed = false

  if (backup.title) {
    settings.title = backup.title
    delete backup.title
    writeJsonAtomic(backupPath, backup)
    restored = true
    changed = true
  } else if (BETTER_AGY_TITLE_RE.test(String(settings.title?.command || ''))) {
    delete settings.title
    changed = true
  }
  if (changed) writeJsonAtomic(paths.settingsJson, settings)
  return { settingsPath: paths.settingsJson, restored }
}

function loadCatalog () {
  const mkt = readPlainObjectSafe(MARKETPLACE_PATH, { plugins: [] })
  return Array.isArray(mkt.plugins) ? mkt.plugins : []
}

function samplePayload () {
  return {
    cwd: process.cwd(),
    workspace: { project_dir: process.cwd(), current_dir: process.cwd() },
    agent_state: 'working',
    terminal_width: process.stdout.columns || 110,
    model: { id: 'Gemini 4 Neon (High)', display_name: 'Gemini 4 Neon (High)', effort: 'high' },
    context_window: {
      used_percentage: 62,
      total_input_tokens: 18400,
      total_output_tokens: 4200,
      current_usage: { input_tokens: 1400, output_tokens: 380, cache_read_input_tokens: 6200 }
    },
    quota: {
      'gemini-weekly': { remaining_fraction: 0.78, reset_in_seconds: 183600 },
      'gemini-5h': { remaining_fraction: 0.42, reset_in_seconds: 9420 }
    }
  }
}

function runAgy (args, env = process.env) {
  const res = spawnSync('agy', args, { stdio: 'inherit', env })
  return res.status ?? 1
}

function printHelp (out) {
  out.write(`better-agy — plugins & composable terminal meters for Antigravity (agy-cli)

Usage:
  better-agy list                                                          Show catalog vs installed plugins
  better-agy install [plugin...|all] [--statusline] [--replace] [--title] [--auto-update|--no-auto-update]
                                                                           Install plugin(s) via agy plugin install
  better-agy uninstall [plugin...|all]                                     Uninstall plugin(s) via agy plugin uninstall
  better-agy update [--check] [--force]                                    Check for and install newer better-agy releases
  better-agy autoupdate [on|off|status|interval <hours>]                   Configure automatic background updates
  better-agy statusline install [--replace]                                Wire composable statusLine into settings.json
  better-agy statusline uninstall                                          Remove statusLine and restore backup
  better-agy statusline preview                                            Preview rendered ANSI statusLine
  better-agy title install|uninstall|preview                               Manage dynamic terminal window title
  better-agy validate                                                      Validate all plugins & marketplace.json (--strict)
  better-agy doctor                                                        Check Node, agy, git, updater, and settings.json
  better-agy preview <image-path> [--open]                                 Render image preview directly in a real TTY
`)
}

/**
 * Main CLI entrypoint.
 * @param {string[]} argv
 * @param {{ stdout?: NodeJS.WritableStream, stderr?: NodeJS.WritableStream, env?: NodeJS.ProcessEnv }} [io]
 * @returns {Promise<number>}
 */
export async function runCli (argv, io = {}) {
  const stdout = io.stdout ?? process.stdout
  const stderr = io.stderr ?? process.stderr
  const env = io.env ?? process.env
  const [cmd, sub, ...rest] = argv

  if (!cmd || cmd === 'help' || cmd === '-h' || cmd === '--help') {
    printHelp(stdout)
    return 0
  }

  if (cmd === 'list') {
    const installed = new Map(listInstalledPlugins({ env }).map(p => [p.name, p]))
    for (const p of loadCatalog()) {
      const state = installed.get(p.name)
      const badge = state ? (state.enabled ? '[enabled]' : '[disabled]') : '[available]'
      stdout.write(`${p.name.padEnd(15)} ${badge.padEnd(12)} ${p.description}\n`)
    }
    return 0
  }

  if (cmd === 'install') {
    const args = [sub, ...rest].filter(Boolean)
    if (args.includes('--help') || args.includes('-h')) {
      printHelp(stdout)
      return 0
    }
    const flags = new Set()
    const positional = []
    for (const a of args) {
      if (a.startsWith('-')) {
        if (!INSTALL_FLAGS.has(a)) {
          stderr.write(`Unknown install flag: ${a}\n`)
          return 1
        }
        flags.add(a)
      } else {
        positional.push(a)
      }
    }
    const catalog = loadCatalog()
    const names = positional.length === 0 || positional.includes('all')
      ? catalog.map(p => p.name)
      : [...new Set(positional)]

    // Validate every requested plugin name before mutating installed state.
    for (const name of names) {
      if (!catalog.some(p => p.name === name)) {
        stderr.write(`Unknown plugin: ${name}\n`)
        return 1
      }
    }

    for (const name of names) {
      const entry = catalog.find(p => p.name === name)
      const absDir = resolvePluginSourceDir(entry.source)
      stdout.write(`Installing ${name}...\n`)
      const code = runAgy(['plugin', 'install', absDir], env)
      if (code !== 0) return code
    }
    const paths = resolvePaths(env)
    syncRuntimeLib(paths, env)
    if (flags.has('--no-auto-update')) {
      saveUpdateConfig({ autoUpdate: false }, { env })
    } else if (flags.has('--auto-update')) {
      saveUpdateConfig({ autoUpdate: true }, { env })
    } else if (!fs.existsSync(path.join(paths.betterAgyDir, 'update-config.json'))) {
      saveUpdateConfig({ autoUpdate: false }, { env })
    }
    if (flags.has('--statusline') || flags.has('--with-statusline')) {
      const res = installStatusLine({ env, replace: flags.has('--replace'), skipSync: true })
      stdout.write(`StatusLine installed → ${res.settingsPath}\n`)
    }
    if (flags.has('--title') || flags.has('--with-title')) {
      const res = installTitle({ env, skipSync: true })
      stdout.write(`Window title installed → ${res.settingsPath}\n`)
    }
    return 0
  }

  if (cmd === 'update') {
    const args = [sub, ...rest].filter(Boolean)
    if (args.includes('--help') || args.includes('-h')) {
      printHelp(stdout)
      return 0
    }
    const flags = new Set()
    for (const a of args) {
      if (!UPDATE_FLAGS.has(a)) {
        stderr.write(`Unknown update argument: ${a}\n`)
        return 1
      }
      flags.add(a)
    }
    const st = loadUpdateState({ env })
    const currentVersion = st.installedVersion && st.installedVersion !== '0.0.0'
      ? st.installedVersion
      : packageVersion()
    if (flags.has('--check')) {
      const res = await checkForUpdates({ env, currentVersion })
      if (!res.ok) {
        stderr.write(`Update check failed: ${res.error}\n`)
        return 1
      }
      if (res.updateAvailable) {
        const pluginInfo = res.outdatedPlugins.length ? ` (outdated plugins: ${res.outdatedPlugins.join(', ')})` : ''
        stdout.write(`Update available: v${res.latestVersion} (installed: v${res.currentVersion})${pluginInfo}\n`)
        stdout.write('Run `better-agy update` (or re-run install.sh) to apply.\n')
      } else {
        stdout.write(`better-agy is up to date (v${res.latestVersion}).\n`)
      }
      return 0
    }
    const res = await performUpdate({ env, currentVersion, force: flags.has('--force') })
    if (!res.ok) {
      stderr.write(`Update failed: ${res.error}\n`)
      return 1
    }
    if (res.updated) {
      stdout.write(`Updated better-agy to v${res.latestVersion} (${res.updatedPlugins.length} plugin(s) updated). Restart agy to reload.\n`)
    } else {
      stdout.write(`better-agy is already up to date (v${res.latestVersion}).\n`)
    }
    return 0
  }

  if (cmd === 'autoupdate') {
    if (sub === 'on' || sub === 'off') {
      const cfg = saveUpdateConfig({ autoUpdate: sub === 'on' }, { env })
      stdout.write(`better-agy auto-update ${cfg.autoUpdate ? 'enabled' : 'disabled'} (checks every ${Math.round(cfg.intervalMs / 3600000)}h).\n`)
      return 0
    }
    if (sub === 'interval') {
      const hours = parseIntervalHours(rest[0])
      if (!hours) {
        stderr.write('Interval must be a whole number of hours between 1 and 168.\n')
        return 1
      }
      saveUpdateConfig({ intervalMs: hours * 60 * 60 * 1000 }, { env })
      stdout.write(`better-agy update check interval set to ${hours}h.\n`)
      return 0
    }
    if (!sub || sub === 'status') {
      const cfg = loadUpdateConfig({ env })
      const st = loadUpdateState({ env })
      const last = st.lastCheckedAt ? new Date(st.lastCheckedAt).toISOString() : 'never'
      stdout.write(`auto-update: ${cfg.autoUpdate ? 'on' : 'off'} · interval=${Math.round(cfg.intervalMs / 3600000)}h · installed=v${st.installedVersion} · latest=${st.latestVersion ? `v${st.latestVersion}` : 'unknown'} · lastCheck=${last}\n`)
      return 0
    }
    stderr.write(`Unknown autoupdate subcommand: ${sub}\n`)
    printHelp(stderr)
    return 1
  }

  if (cmd === 'uninstall') {
    const args = [sub, ...rest].filter(Boolean)
    for (const a of args) {
      if (a.startsWith('-')) {
        stderr.write(`Unknown uninstall flag: ${a}\n`)
        return 1
      }
    }
    const names = args.length === 0 || args.includes('all')
      ? loadCatalog().map(p => p.name)
      : [...new Set(args)]
    for (const name of names) {
      if (!PLUGIN_NAME_RE.test(name)) {
        stderr.write(`Invalid plugin name: ${name}\n`)
        return 1
      }
    }
    let failed = 0
    for (const name of names) {
      stdout.write(`Uninstalling ${name}...\n`)
      const code = runAgy(['plugin', 'uninstall', name], env)
      if (code !== 0) failed++
    }
    return failed === 0 ? 0 : 1
  }

  if (cmd === 'statusline') {
    if (sub === 'install') {
      for (const a of rest) {
        if (a !== '--replace') {
          stderr.write(`Unknown statusline flag: ${a}\n`)
          return 1
        }
      }
      const res = installStatusLine({ env, replace: rest.includes('--replace') })
      stdout.write(`Installed better-agy statusLine → ${res.settingsPath}\n`)
      if (res.backedUp) stdout.write('Previous statusLine backed up.\n')
      return 0
    }
    if (sub === 'uninstall') {
      const res = uninstallStatusLine({ env })
      stdout.write(`Removed better-agy statusLine from ${res.settingsPath}${res.restored ? ' (restored backup)' : ''}.\n`)
      return 0
    }
    if (sub === 'preview' || !sub) {
      const line = renderStatusLine(samplePayload(), {
        enabledPlugins: new Set(['context-meter', 'token-meter', 'sub-meter']),
        pluginDataDir: '',
        betterAgyDir: '',
        quotaCache: null,
        env
      })
      stdout.write(`${line}\n`)
      return 0
    }
    stderr.write(`Unknown statusline subcommand: ${sub}\n`)
    printHelp(stderr)
    return 1
  }

  if (cmd === 'title') {
    if (sub === 'install') {
      const res = installTitle({ env })
      stdout.write(`Installed better-agy title → ${res.settingsPath}\n`)
      return 0
    }
    if (sub === 'uninstall') {
      const res = uninstallTitle({ env })
      stdout.write(`Removed better-agy title from ${res.settingsPath}${res.restored ? ' (restored backup)' : ''}.\n`)
      return 0
    }
    if (sub === 'preview' || !sub) {
      stdout.write(`${renderTitle(samplePayload())}\n`)
      return 0
    }
    stderr.write(`Unknown title subcommand: ${sub}\n`)
    printHelp(stderr)
    return 1
  }

  if (cmd === 'validate') {
    let failed = 0
    const catalog = loadCatalog()
    if (catalog.length === 0) {
      stderr.write('marketplace.json lists no plugins.\n')
      return 1
    }
    for (const p of catalog) {
      let absDir
      try {
        absDir = resolvePluginSourceDir(p.source)
      } catch (err) {
        stderr.write(`${err.message}\n`)
        failed++
        continue
      }
      const manifest = readJsonSafe(path.join(absDir, 'plugin.json'), null)
      if (!manifest || manifest.name !== p.name || manifest.version !== p.version || manifest.description !== p.description) {
        stderr.write(`Catalog mismatch for ${p.name}: check marketplace.json vs ${p.source}/plugin.json\n`)
        failed++
        continue
      }
      stdout.write(`Validating ${p.name}...\n`)
      const code = runAgy(['plugin', 'validate', '--strict', absDir], env)
      if (code !== 0) failed++
    }
    if (failed === 0) {
      stdout.write(`Catalog check passed (${catalog.length} plugins matched marketplace.json).\n`)
    } else {
      stderr.write(`Validation failed (${failed} plugin(s) had errors).\n`)
    }
    return failed === 0 ? 0 : 1
  }

  if (cmd === 'doctor') {
    const paths = resolvePaths(env)
    const agyOk = spawnSync('agy', ['--help'], { stdio: 'ignore', timeout: 5000, env }).status === 0
    const gitOk = spawnSync('git', ['--version'], { stdio: 'ignore', timeout: 5000, env }).status === 0
    const nodeMajor = Number(process.versions.node.split('.')[0])
    let settings = {}
    let settingsCorrupt = false
    try {
      settings = readSettingsStrict(paths.settingsJson)
    } catch {
      settingsCorrupt = true
    }
    const installed = listInstalledPlugins({ env })
    const catalogNames = new Set(loadCatalog().map(p => p.name))
    const ours = installed.filter(p => catalogNames.has(p.name))

    const updCfg = loadUpdateConfig({ env })
    const updState = loadUpdateState({ env })
    const lastCheck = updState.lastCheckedAt ? new Date(updState.lastCheckedAt).toISOString() : 'never'

    let settingsMode = 'missing'
    if (settingsCorrupt) {
      settingsMode = '✖ invalid JSON'
    } else {
      try {
        const mode = fs.statSync(paths.settingsJson).mode & 0o777
        settingsMode = process.platform === 'win32'
          ? 'present ✓'
          : (mode === 0o600 ? '0600 ✓' : `0${mode.toString(8)} (expected 0600)`)
      } catch {}
    }

    let quotaCacheInfo = 'none'
    const qc = readPlainObjectSafe(path.join(paths.pluginDataDir, 'sub-meter', 'quota-cache.json'), null)
    if (qc && typeof qc.fetchedAt === 'number' && qc.fetchedAt > 0) {
      const ageSec = Math.max(0, Math.round((Date.now() - qc.fetchedAt) / 1000))
      quotaCacheInfo = `${ageSec}s ago${qc.quota ? '' : ' (no data)'}`
    } else if (qc && typeof qc.lastAttemptAt === 'number') {
      quotaCacheInfo = 'last fetch failed'
    }

    stdout.write(`Node.js:    ${process.version} ${nodeMajor >= 22 ? '✓' : '✖ (requires >=22)'}\n`)
    stdout.write(`agy CLI:    ${agyOk ? '✓ available' : '✖ not found'}\n`)
    stdout.write(`git:        ${gitOk ? '✓ available' : '✖ not found'}\n`)
    stdout.write(`settings:   ${paths.settingsJson} (${settingsMode})\n`)
    stdout.write(`statusLine: ${settings.statusLine?.command || '(not configured)'}\n`)
    stdout.write(`title:      ${settings.title?.command || '(not configured)'}\n`)
    stdout.write(`plugins:    ${ours.length}/${catalogNames.size} better-agy plugins installed\n`)
    stdout.write(`quotaCache: ${quotaCacheInfo}\n`)
    stdout.write(`autoUpdate: ${updCfg.autoUpdate ? 'on' : 'off'} (every ${Math.round(updCfg.intervalMs / 3600000)}h · v${updState.installedVersion} · last check: ${lastCheck})\n`)
    return nodeMajor >= 22 && agyOk && gitOk ? 0 : 1
  }

  if (cmd === 'preview') {
    const args = [sub, ...rest].filter(Boolean)
    let file = null
    const extra = []
    let endOfOpts = false
    for (const arg of args) {
      if (!endOfOpts && arg === '--') {
        endOfOpts = true
        continue
      }
      if (!endOfOpts && arg === '--open') {
        extra.push('--open')
      } else if (!endOfOpts && arg.startsWith('-')) {
        stderr.write(`Unknown preview flag: ${arg}\n`)
        return 1
      } else if (!file) {
        file = arg
      } else {
        stderr.write(`Unexpected preview argument: ${arg}\n`)
        return 1
      }
    }
    if (!file) {
      stderr.write('Usage: better-agy preview <image-path> [--open]\n')
      return 1
    }
    const script = path.join(REPO_ROOT, 'plugins', 'image-preview', 'scripts', 'render.mjs')
    const res = spawnSync(process.execPath, [script, '--mode', 'tty', ...extra, '--', file], { stdio: 'inherit', env })
    return res.status ?? 1
  }

  stderr.write(`Unknown command: ${cmd}\n`)
  printHelp(stderr)
  return 1
}

if (isDirectRun(import.meta.url)) {
  runCli(process.argv.slice(2))
    .then(code => process.exit(code))
    .catch(err => {
      process.stderr.write(`Error: ${err.message}\n`)
      process.exit(1)
    })
}
