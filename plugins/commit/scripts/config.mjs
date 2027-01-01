#!/usr/bin/env node
/**
 * CLI configuration helper for commit (/commit lang <en|es|auto|code>).
 * Persists preferred commit message language (default: en) into PLUGIN_DATA/config.json.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const VALID_LANG_RE = /^(?:auto|[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2})$/i

function defaultDataDir () {
  return process.env.PLUGIN_DATA || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'plugin_data', 'commit')
}

function stripCtrl (text) {
  return String(text ?? '').replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, '')
}

function loadConfig (dataDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && typeof parsed.language === 'string' && VALID_LANG_RE.test(parsed.language)) {
      return { language: parsed.language.toLowerCase() === 'auto' ? 'auto' : parsed.language }
    }
  } catch {}
  return { language: 'en' }
}

function saveConfig (dataDir, cfg) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const target = path.join(dataDir, 'config.json')
  const tmp = `${target}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(cfg, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
    fs.renameSync(tmp, target)
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }) } catch {}
    throw err
  }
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
    cfg.language = val.toLowerCase() === 'auto' ? 'auto' : val
    saveConfig(dataDir, cfg)
    write(`commit language set to ${cfg.language}.\n`)
    return 0
  }

  if (!cmd || cmd === 'status') {
    write(`commit: language=${cfg.language}\n`)
    return 0
  }

  write(`Unknown subcommand: ${stripCtrl(cmd)}. Usage: status | lang <en|es|auto|bcp47-code>\n`)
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
