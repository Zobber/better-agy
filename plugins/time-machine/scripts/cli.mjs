#!/usr/bin/env node
/**
 * CLI for /timeline: lists snapshots, jumps to any snapshot with automatic safety backup,
 * undoes the last jump, and prunes expired refs.
 */
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

import {
  captureTree,
  commitExists,
  deleteRef,
  diffStat,
  listSessionRefIds,
  locate,
  move,
  MoveBlocked,
  pruneRefs,
  snapshot
} from '../src/git.mjs'
import { formatTimeline, nextId } from '../src/states.mjs'
import {
  defaultDataDir,
  loadSession,
  reconcileRepoSessions,
  resolveSessionId,
  saveSession,
  withSessionLock
} from '../src/store.mjs'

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
    const hasArg = arg !== undefined
    if (hasArg && !String(arg).trim()) {
      write('Invalid prune age: days must be a non-negative number.\n')
      return 1
    }
    const days = hasArg ? Number(arg) : 14
    if (!Number.isFinite(days) || days < 0) {
      write('Invalid prune age: days must be a non-negative number.\n')
      return 1
    }
    const dropped = pruneRefs(probe, days)
    reconcileRepoSessions(dataDir, probe.top, sid => listSessionRefIds(probe, sid))
    write(`Pruned ${dropped} expired Time Machine snapshot ref(s).\n`)
    return 0
  }

  const sessionId = resolveSessionId(dataDir, probe.top, opts.sessionId) || resolveSessionId(dataDir, cwd, null)
  if (!sessionId) {
    write('No Time Machine snapshots recorded for this repository yet.\n')
    return 0
  }

  if (cmd === 'list') {
    const session = loadSession(dataDir, sessionId)
    write(formatTimeline(session))
    return 0
  }

  if (cmd === 'goto' || cmd === 'undo') {
    const normalizedArg = arg !== undefined ? String(arg).trim().replace(/^#/, '') : ''
    if (cmd === 'goto' && (!normalizedArg || !/^\d+$/.test(normalizedArg))) {
      write('Usage: /timeline goto <id>\n')
      return 1
    }
    const repo = locate(cwd, sessionId)
    if (!repo) {
      write('Time Machine requires a git repository.\n')
      return 1
    }
    return withSessionLock(dataDir, sessionId, () => {
      const session = loadSession(dataDir, sessionId)
      const targetId = cmd === 'undo' ? session.prevCursor : Number(normalizedArg)
      const target = session.states.find(s => s.id === targetId)
      if (!target) {
        write(cmd === 'undo' ? 'Nothing to undo.\n' : `Snapshot #${arg} not found.\n`)
        return 1
      }
      if (!commitExists(repo, target.commit)) {
        write(`Snapshot #${target.id} is no longer available in git (it may have been pruned).\n`)
        return 1
      }

      const current = session.states.find(s => s.id === session.cursor)
      const preTree = captureTree(repo)
      if (current && current.id === target.id && current.tree === preTree) {
        write(`Already at snapshot #${target.id} (${target.label}).\n`)
        return 0
      }

      // Capture current working tree before moving so every restore is itself undoable.
      let fromState = current
      let createdBackupRef = null
      if (!current || current.tree !== preTree || !commitExists(repo, current.commit)) {
        const preId = nextId(session.states)
        const preSnap = snapshot(repo, preId, 'auto-backup before jump', preTree)
        createdBackupRef = preSnap.ref
        const stats = current && commitExists(repo, current.commit)
          ? diffStat(repo, current.commit, preSnap.commit)
          : { filesChanged: 0 }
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
        if (createdBackupRef) deleteRef(repo, createdBackupRef)
        if (err instanceof MoveBlocked) {
          write(`MoveBlocked: ${err.message}\n`)
          return 1
        }
        write(`Restore failed: ${err.message}\n`)
        return 1
      }
    })
  }

  // Allow shorthand `/timeline 3` or `/timeline #3` as alias for `goto 3`.
  if (/^#?\d+$/.test(cmd)) return runCli(['goto', cmd.replace(/^#/, '')], opts)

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
