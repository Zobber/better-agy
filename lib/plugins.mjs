/**
 * Fast, read-only Antigravity plugin discovery for statusLine and CLI status reporting.
 * Mirrors agy precedence: ~/.gemini/config/config.json beats plugin.json's `disabled` flag.
 */
import fs from 'node:fs'
import path from 'node:path'

import { resolvePaths } from './paths.mjs'

function readJsonSafe (filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

/**
 * List installed global plugins and resolve their effective enabled state.
 * Never executes plugin code; reads only manifest and config JSON files.
 * @param {{ env?: NodeJS.ProcessEnv }} [options]
 */
export function listInstalledPlugins (options = {}) {
  const paths = resolvePaths(options.env)
  const config = readJsonSafe(paths.configJson)
  const overrides = config?.plugins && typeof config.plugins === 'object' ? config.plugins : {}

  let entries = []
  try {
    entries = fs.readdirSync(paths.pluginsDir, { withFileTypes: true })
  } catch {
    return []
  }

  const results = []
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
    const dirName = entry.name
    const pluginDir = path.join(paths.pluginsDir, dirName)
    const manifest =
      readJsonSafe(path.join(pluginDir, '.antigravity-plugin', 'plugin.json')) ??
      readJsonSafe(path.join(pluginDir, 'plugin.json'))
    if (!manifest) continue

    // config.json explicit toggle always takes precedence over plugin.json default.
    const override = overrides[dirName]
    const enabled = typeof override?.enabled === 'boolean' ? override.enabled : manifest.disabled !== true
    results.push({
      name: manifest.name || dirName,
      dirName,
      enabled,
      version: manifest.version || '0.0.0',
      path: pluginDir
    })
  }
  return results.sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Return the set of currently enabled installed plugin names.
 * @param {{ env?: NodeJS.ProcessEnv }} [options]
 * @returns {Set<string>}
 */
export function getEnabledPlugins (options = {}) {
  const enabled = new Set()
  for (const plugin of listInstalledPlugins(options)) {
    if (plugin.enabled) enabled.add(plugin.name)
  }
  return enabled
}
