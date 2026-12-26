/**
 * Fast, read-only Antigravity plugin discovery for statusLine and CLI status reporting.
 * Mirrors agy precedence: ~/.gemini/config/config.json beats plugin.json's `disabled` flag.
 */
import fs from 'node:fs'
import path from 'node:path'

import { readPlainObjectSafe } from './fs-utils.mjs'
import { resolvePaths } from './paths.mjs'

/**
 * List installed global plugins and resolve their effective enabled state.
 * Never executes plugin code; reads only manifest and config JSON files.
 * @param {{ env?: NodeJS.ProcessEnv }} [options]
 */
export function listInstalledPlugins (options = {}) {
  const paths = resolvePaths(options.env)
  const config = readPlainObjectSafe(paths.configJson, null)
  const overrides = config?.plugins && typeof config.plugins === 'object' && !Array.isArray(config.plugins)
    ? config.plugins
    : {}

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
    // Check standard root plugin.json first to halve ENOENT syscalls on the 300ms hot path.
    const manifest =
      readPlainObjectSafe(path.join(pluginDir, 'plugin.json'), null) ??
      readPlainObjectSafe(path.join(pluginDir, '.antigravity-plugin', 'plugin.json'), null)
    if (!manifest) continue

    // config.json explicit toggle always takes precedence over plugin.json default.
    const override = Object.hasOwn(overrides, dirName) ? overrides[dirName] : null
    const enabled = typeof override?.enabled === 'boolean' ? override.enabled : manifest.disabled !== true
    const name = typeof manifest.name === 'string' && manifest.name ? manifest.name : dirName
    const version = typeof manifest.version === 'string' && manifest.version ? manifest.version : '0.0.0'
    results.push({ name, dirName, enabled, version, path: pluginDir })
  }
  return results.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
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
