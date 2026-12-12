#!/usr/bin/env node
/**
 * CLI configuration helper for commit (/commit lang <en|es|auto|code>).
 * Persists preferred commit message language (default: en) into PLUGIN_DATA/config.json.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const VALID_LANG_RE = /^(?:auto|[a-z]{2}(?:-[A-Za-z]{2,4})?)$/

function defaultDataDir () {
  return process.env.PLUGIN_DATA || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'plugin_data', 'commit')
}

function loadConfig (dataDir) {
  try {
    return { language: 'en', ...JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8')) }
  } catch {
    return { language: 'en' }
  }
}

function saveConfig (dataDir, cfg) {
  fs.mkdirSync(dataDir, { recursive: true })
  const target = path.join(dataDir, 'config.json')
  const tmp = `${target}.tmp.${process.pid}`
  fs.writeFileSync(tmp, `${JSON.stringify(cfg, null, 2)}\n`)
  fs.renameSync(tmp, target)
}

/**
 * @param {string[]} argv
 * @param {{ dataDir?: string, write?: (s: string) => void }} [opts]
 */
export function runCli (argv, opts = {}) {
  const dataDir = opts.dataDir || defaultDataDir()
  const write = opts.write || (s => process.stdout.write(s))
  const cfg = loadConfig(dataDir)
  const [cmd, arg] = argv

  if (cmd === 'lang' || cmd === 'language') {
    const val = String(arg || '').trim()
    if (!VALID_LANG_RE.test(val)) {
      write('Usage: lang <en|es|auto|bcp47-code>\n')
      return 1
    }
    cfg.language = val
    saveConfig(dataDir, cfg)
    write(`commit language set to ${cfg.language}.\n`)
    return 0
  }

  write(`commit: language=${cfg.language}\n`)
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
