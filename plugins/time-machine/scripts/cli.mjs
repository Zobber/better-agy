#!/usr/bin/env node
/**
 * CLI for /timeline: lists snapshots, jumps to any snapshot with automatic safety backup,
 * undoes the last jump, and prunes expired refs.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { captureTree, commitExists, diffStat, listSessionRefIds, locate, move, MoveBlocked, pruneRefs, snapshot } from '../src/git.mjs'
import { formatTimeline, nextId } from '../src/states.mjs'
import { defaultDataDir, loadSession, resolveSessionId, saveSession } from '../src/store.mjs'

/**
 * @param {string[]} argv
 * @param {{ cwd?: string, dataDir?: string, sessionId?: string, write?: (s: string) => void }} [opts]
 */
export function runCli (argv, opts = {}) {
  const cwd = opts.cwd || process.cwd()
  const dataDir = opts.dataDir || defaultDataDir()
  const write = opts.write || (s => process.stdout.write(s))

  const [cmd = 'list', arg] = argv
  const probe = locate(cwd, 'probe')
  if (!probe) {
    write('Time Machine requires a git repository.\n')
    return 1
  }

  if (cmd === 'prune') {
    const days = arg ? Number(arg) : 14
    const dropped = pruneRefs(probe, Number.isFinite(days) ? days : 14)
    const activeId = resolveSessionId(dataDir, probe.top, opts.sessionId) || resolveSessionId(dataDir, cwd, null)
    if (activeId) {
      const activeRepo = locate(cwd, activeId)
      const activeSession = loadSession(dataDir, activeId)
      const liveIds = listSessionRefIds(activeRepo)
      const kept = activeSession.states.filter(s => liveIds.has(s.id))
      if (kept.length !== activeSession.states.length) {
        activeSession.states = kept
        if (!liveIds.has(activeSession.cursor)) activeSession.cursor = kept.at(-1)?.id ?? null
        if (!liveIds.has(activeSession.prevCursor)) activeSession.prevCursor = null
        saveSession(dataDir, activeSession)
      }
    }
    write(`Pruned ${dropped} expired Time Machine snapshot ref(s).\n`)
    return 0
  }

  const sessionId = resolveSessionId(dataDir, probe.top, opts.sessionId) || resolveSessionId(dataDir, cwd, null)
  if (!sessionId) {
    write('No Time Machine snapshots recorded for this repository yet.\n')
    return 0
  }

  const repo = locate(cwd, sessionId)
  const session = loadSession(dataDir, sessionId)

  if (cmd === 'list') {
    write(formatTimeline(session))
    return 0
  }

  if (cmd === 'goto' || cmd === 'undo') {
    const targetId = cmd === 'undo' ? session.prevCursor : Number(arg)
    const target = session.states.find(s => s.id === targetId)
    if (!target) {
      write(cmd === 'undo' ? 'Nothing to undo.\n' : `Snapshot #${arg} not found.\n`)
      return 1
    }
    if (!commitExists(repo, target.commit)) {
      write(`Snapshot #${target.id} is no longer available in git (it may have been pruned).\n`)
      return 1
    }

    // Capture current working tree before moving so every restore is itself undoable,
    // checking captureTree first so unchanged jumps never leave orphan git refs.
    const current = session.states.find(s => s.id === session.cursor)
    let fromState = current
    const preTree = captureTree(repo)
    if (!current || current.tree !== preTree) {
      const preId = nextId(session.states)
      const preSnap = snapshot(repo, preId, 'auto-backup before jump', preTree)
      const stats = current ? diffStat(repo, current.commit, preSnap.commit) : { filesChanged: 0 }
      fromState = {
        id: preId,
        parent: session.cursor,
        commit: preSnap.commit,
        tree: preSnap.tree,
        at: Date.now(),
        label: 'before restore',
        filesChanged: stats.filesChanged
      }
      session.states.push(fromState)
    }

    try {
      const moved = move(repo, fromState.commit, target.commit)
      session.prevCursor = fromState.id
      session.cursor = target.id
      saveSession(dataDir, session)
      write(`Restored working tree to #${target.id} (${target.label}) — ${moved.length} file(s) updated. Run \`/timeline undo\` to revert.\n`)
      return 0
    } catch (err) {
      if (err instanceof MoveBlocked) {
        write(`MoveBlocked: ${err.message}\n`)
        return 1
      }
      throw err
    }
  }

  // Allow shorthand `/timeline 3` as alias for `goto 3`.
  if (/^\d+$/.test(cmd)) return runCli(['goto', cmd], opts)

  write('Usage: list | goto <id> | undo | prune [days]\n')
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
