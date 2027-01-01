#!/usr/bin/env node
/**
 * Skill fallback CLI for /after and /before.
 * Resolves the active session for the current working directory via by-cwd/<sha256>.json.
 */
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

import { parseCommand } from '../src/parse.mjs'
import { renderCard } from '../src/render.mjs'
import { defaultDataDir, loadQueue, resolveSessionId, saveQueue, withQueueLock } from '../src/store.mjs'
import { applyParsedOp } from './hook.mjs'

/**
 * @param {string[]} argv
 * @param {{ cwd?: string, dataDir?: string, sessionId?: string, write?: (s: string) => void }} [opts]
 */
export function runCli (argv, opts = {}) {
  const cwd = opts.cwd || process.cwd()
  const dataDir = opts.dataDir || defaultDataDir()
  const write = opts.write || (s => process.stdout.write(s))

  const cmd = argv[0] === 'before' ? 'before' : 'after'
  const rawArgs = argv.slice(argv[0] === 'after' || argv[0] === 'before' ? 1 : 0).join(' ')
  const op = parseCommand(cmd, rawArgs)
  const sessionId = resolveSessionId(dataDir, cwd, opts.sessionId)
  if (!sessionId) {
    if (op.type === 'help' || op.type === 'list') {
      const res = applyParsedOp({ sessionId: 'none', nextId: 1, paused: false, capReached: false, active: null, pending: [], consecutiveRuns: 0, history: [] }, op)
      write(`${res.markdown || renderCard(res.state, res.note)}\n`)
      return 0
    }
    write('No active /after session found for this directory yet. Run a normal turn or `/after` hook first.\n')
    return 1
  }

  return withQueueLock(dataDir, sessionId, () => {
    const state = loadQueue(dataDir, sessionId)
    const res = applyParsedOp(state, op)
    if (!res.readOnly) saveQueue(dataDir, res.state, cwd)
    write(`${res.markdown || renderCard(res.state, res.note)}\n`)
    return 0
  })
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
