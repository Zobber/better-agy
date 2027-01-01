#!/usr/bin/env node
/**
 * Lifecycle hook handler for time-machine (PreInvocation, PostToolUse, Stop).
 * Contract: camelCase stdin JSON -> always exits 0 with `{}` on stdout.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { captureTree, commitExists, diffStat, locate, snapshot } from '../src/git.mjs'
import { nextId } from '../src/states.mjs'
import { defaultDataDir, loadSession, recordCwdLink, saveSession, withSessionLock } from '../src/store.mjs'

const MAX_STDIN_BYTES = 2 * 1024 * 1024

function readStdinBounded () {
  const chunks = []
  let total = 0
  let eagainRetries = 0
  const buf = Buffer.allocUnsafe(64 * 1024)
  const sleepArr = new Int32Array(new SharedArrayBuffer(4))
  while (total < MAX_STDIN_BYTES) {
    let n
    try {
      n = fs.readSync(0, buf, 0, Math.min(buf.length, MAX_STDIN_BYTES - total), null)
      eagainRetries = 0
    } catch (err) {
      if (err?.code === 'EAGAIN' && eagainRetries < 20) {
        eagainRetries++
        Atomics.wait(sleepArr, 0, 0, 5)
        continue
      }
      break
    }
    if (n <= 0) break
    chunks.push(Buffer.from(buf.subarray(0, n)))
    total += n
  }
  return Buffer.concat(chunks).toString('utf8').trim()
}

function summarizeLabel (text, fallback) {
  const clean = String(text || '').replace(/\0/g, '').replace(/\s+/g, ' ').trim()
  if (!clean) return fallback
  return clean.length > 64 ? `${clean.slice(0, 61)}...` : clean
}

/**
 * Process a PreInvocation, PostToolUse, or Stop hook payload.
 * @param {object} payload
 * @param {{ dataDir?: string }} [options]
 */
export function handleHook (payload, options = {}) {
  const event = payload?.hookEventName
  const sessionId = payload?.conversationId
  const cwd = payload?.cwd || payload?.workspacePaths?.[0]
  if (!event || !sessionId || !cwd) return {}

  // PreInvocation fires before every tool-followup model call; only snapshot before the first invocation of a turn.
  if (event === 'PreInvocation' && Number(payload?.invocationNum) > 0) return {}

  const dataDir = options.dataDir || defaultDataDir()
  const repo = locate(cwd, sessionId)
  if (!repo) return {}

  return withSessionLock(dataDir, sessionId, () => {
    const session = loadSession(dataDir, sessionId)
    const sameRoot = !session.repoRoot || session.repoRoot === repo.top
    if (!sameRoot) {
      if (event === 'Stop' && session.turnDirty) {
        session.turnDirty = false
        saveSession(dataDir, session)
      }
      return {}
    }
    if (event === 'Stop' && !session.turnDirty) return {}
    session.repoRoot = repo.top
    if (path.resolve(cwd) !== path.resolve(repo.top)) {
      recordCwdLink(dataDir, cwd, sessionId)
    }

    if (event === 'PreInvocation') {
      const currentState = session.states.find(s => s.id === session.cursor)
      const tree = captureTree(repo)
      if (session.states.length === 0) {
        const id = nextId(session.states)
        const snap = snapshot(repo, id, 'initial baseline', tree)
        session.states.push({ id, parent: null, commit: snap.commit, tree: snap.tree, at: Date.now(), label: 'baseline', filesChanged: 0 })
        session.cursor = id
      } else if (currentState && currentState.tree !== tree) {
        const id = nextId(session.states)
        const snap = snapshot(repo, id, 'manual edits before turn', tree)
        const stats = commitExists(repo, currentState.commit)
          ? diffStat(repo, currentState.commit, snap.commit)
          : { filesChanged: 0 }
        session.states.push({
          id,
          parent: session.cursor,
          commit: snap.commit,
          tree: snap.tree,
          at: Date.now(),
          label: 'manual edits',
          filesChanged: stats.filesChanged
        })
        session.prevCursor = session.cursor
        session.cursor = id
      }
      session.turnDirty = false
      saveSession(dataDir, session)
      return {}
    }

    if (event === 'PostToolUse') {
      if (session.turnDirty && sameRoot) return {}
      session.turnDirty = true
      saveSession(dataDir, session)
      return {}
    }

    if (event === 'Stop') {
      const currentState = session.states.find(s => s.id === session.cursor)
      const tree = captureTree(repo)

      // Skip duplicate snapshot (and avoid writing an orphan git ref) if working tree is unchanged.
      if (currentState && currentState.tree === tree) {
        session.turnDirty = false
        saveSession(dataDir, session)
        return {}
      }

      const id = nextId(session.states)
      const label = summarizeLabel(payload.lastUserInput, `turn #${id}`)
      const snap = snapshot(repo, id, label, tree)

      const stats = currentState && commitExists(repo, currentState.commit)
        ? diffStat(repo, currentState.commit, snap.commit)
        : { filesChanged: 0 }
      session.states.push({
        id,
        parent: session.cursor,
        commit: snap.commit,
        tree: snap.tree,
        at: Date.now(),
        label,
        filesChanged: stats.filesChanged
      })
      session.prevCursor = session.cursor
      session.cursor = id
      session.turnDirty = false
      saveSession(dataDir, session)
      return {}
    }

    return {}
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
  try {
    const raw = readStdinBounded()
    if (raw) handleHook(JSON.parse(raw))
  } catch {
    // Never block or fail an agy turn on snapshot errors.
  }
  process.stdout.write('{}\n')
  process.exit(0)
}
