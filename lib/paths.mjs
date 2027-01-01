/**
 * Canonical Antigravity filesystem paths and per-directory session key helpers.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Resolve all Antigravity config, CLI, and plugin-data paths for a given environment.
 * @param {NodeJS.ProcessEnv} [env=process.env]
 */
export function resolvePaths (env = process.env) {
  const home = path.resolve(env.HOME || env.USERPROFILE || os.homedir())
  const geminiDir = path.join(home, '.gemini')
  const configDir = path.join(geminiDir, 'config')
  const cliDir = path.join(geminiDir, 'antigravity-cli')
  return {
    home,
    geminiDir,
    configDir,
    pluginsDir: path.join(configDir, 'plugins'),
    configJson: path.join(configDir, 'config.json'),
    cliDir,
    settingsJson: path.join(cliDir, 'settings.json'),
    pluginDataDir: path.join(cliDir, 'plugin_data'),
    betterAgyDir: path.join(cliDir, 'better-agy')
  }
}

/** Resolve persistent plugin_data directory for a named plugin. */
export function pluginDataPath (pluginName, env = process.env) {
  return path.join(resolvePaths(env).pluginDataDir, safeSessionId(pluginName))
}

/** Deterministic 16-char hash of a working directory path for concurrent-session indexing. */
export function cwdKey (dir) {
  let resolved = path.resolve(dir || '.')
  try { resolved = fs.realpathSync(resolved) } catch {}
  return crypto.createHash('sha256').update(process.platform === 'win32' ? resolved.toLowerCase() : resolved).digest('hex').slice(0, 16)
}

const WIN_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

/** Sanitize a conversation/session identifier so it can never traverse outside its state directory. */
export function safeSessionId (sessionId) {
  let cleaned = String(sessionId || 'default').replace(/[^A-Za-z0-9._-]/g, '_')
  if (/^\.+$/.test(cleaned) || WIN_RESERVED_RE.test(cleaned)) cleaned = `_${cleaned}`
  if (cleaned.length > 128) {
    const hash = crypto.createHash('sha256').update(cleaned).digest('hex').slice(0, 12)
    cleaned = `${cleaned.slice(0, 115)}_${hash}`
  }
  return cleaned
}
