#!/usr/bin/env node
/**
 * PreInvocation and Stop hook handler for the after prompt queue.
 * - PreInvocation intercepts `/after` / `/before`, mutates queue in PLUGIN_DATA, shows a
 *   zero-token user_markdown card, and terminates before invoking the model.
 * - Stop drains queued tasks strictly one by one on NO_TOOL_CALL completions, bounded by
 *   MAX_CONSECUTIVE_RUNS (20) so loops are structurally impossible.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { parseCommand } from '../src/parse.mjs'
import {
  addTask,
  clearQueue,
  editTask,
  markIdle,
  moveTask,
  pauseQueue,
  removeTasks,
  resumeQueue,
  takeNext,
  undoQueue
} from '../src/queue.mjs'
import { renderCard, renderHelp } from '../src/render.mjs'
import { defaultDataDir, loadQueue, recordCwdLink, saveQueue } from '../src/store.mjs'

export const MAX_CONSECUTIVE_RUNS = 20

export function applyParsedOp (state, op) {
  switch (op.type) {
    case 'add': return addTask(state, op.text, op.where)
    case 'rm': return removeTasks(state, op.target)
    case 'edit': return editTask(state, op.id, op.text)
    case 'mv': return moveTask(state, op.id, op.to)
    case 'pause': return pauseQueue(state)
    case 'resume': return resumeQueue(state)
    case 'clear': return clearQueue(state)
    case 'undo': return undoQueue(state)
    case 'help': return { state, markdown: renderHelp() }
    case 'list':
    default:
      return { state, note: '' }
  }
}

/**
 * Process PreInvocation or Stop hook payload for /after.
 * @param {object} payload
 * @param {{ dataDir?: string }} [options]
 */
export function handleHook (payload, options = {}) {
  const event = payload?.hookEventName
  const sessionId = payload?.conversationId
  const cwd = payload?.cwd || payload?.workspacePaths?.[0]
  if (!event || !sessionId) return {}

  const dataDir = options.dataDir || defaultDataDir()

  if (event === 'PreInvocation') {
    const raw = typeof payload.lastUserInput === 'string' ? payload.lastUserInput.trim() : ''
    const match = raw.match(/^\/(after|before)(?:\s+([\s\S]*))?$/)
    const state = loadQueue(dataDir, sessionId)

    if (!match) {
      // Keep by-cwd index fresh for CLI lookups and reset burst counter on manual user prompts.
      if (cwd) recordCwdLink(dataDir, cwd, sessionId)
      if (state.consecutiveRuns > 0) {
        saveQueue(dataDir, { ...state, consecutiveRuns: 0 }, cwd)
      }
      return {}
    }

    const op = parseCommand(match[1], match[2] || '')
    const res = applyParsedOp(state, op)
    saveQueue(dataDir, res.state, cwd)
    const md = res.markdown || renderCard(res.state, res.note)

    return {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: '',
            metadata: { user_markdown: md }
          }
        }
      ],
      terminationBehavior: 'terminate'
    }
  }

  if (event === 'Stop') {
    if (payload.fullyIdle === false) return {}

    const state = loadQueue(dataDir, sessionId)
    if (payload.terminationReason && payload.terminationReason !== 'NO_TOOL_CALL') {
      // Clear active badge when a turn ends in ERROR/USER_CANCELED so statusLine does not stay stuck.
      if (state.active) saveQueue(dataDir, markIdle(state), cwd)
      return {}
    }

    if (state.paused || state.pending.length === 0) {
      if (state.active) saveQueue(dataDir, markIdle(state), cwd)
      return {}
    }

    // Hard safety cap prevents infinite loops even if state is corrupted externally.
    if ((state.consecutiveRuns || 0) >= MAX_CONSECUTIVE_RUNS) {
      saveQueue(dataDir, markIdle(state), cwd)
      return {}
    }

    const { task, state: nextState } = takeNext(state)
    if (!task) return {}
    saveQueue(dataDir, nextState, cwd)

    return {
      decision: 'continue',
      reason: `Now execute the next queued /after task (#${task.id}):\n\n${task.text}`
    }
  }

  return {}
}

function isDirectRun () {
  try {
    return fs.realpathSync(process.argv[1] || '') === fs.realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isDirectRun()) {
  let out = {}
  try {
    const raw = fs.readFileSync(0, 'utf8').trim()
    if (raw) out = handleHook(JSON.parse(raw))
  } catch {
    out = {}
  }
  process.stdout.write(`${JSON.stringify(out)}\n`)
  process.exit(0)
}
