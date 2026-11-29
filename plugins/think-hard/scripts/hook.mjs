#!/usr/bin/env node
/**
 * PreInvocation hook for think-hard.
 * Contract: reads camelCase PreInvocation JSON on stdin, emits injectSteps JSON on stdout.
 * Triggers on a single leading `+` (ignoring `++` expressions and lone `+`).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MARK = '+'

/**
 * Detect single `+` prefix and inject a structured deep-reasoning protocol.
 * @param {{ lastUserInput?: string }} payload
 */
export function handlePreInvocation (payload) {
  const raw = typeof payload?.lastUserInput === 'string' ? payload.lastUserInput : ''
  if (!raw.startsWith(MARK) || raw.startsWith(MARK + MARK)) return {}

  const task = raw.slice(MARK.length).trim()
  if (!task) return {}

  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage:
            `Think Hard mode is active for this turn. Before acting or answering the task below:\n` +
            `1. Decompose the problem and state the invariants and constraints explicitly.\n` +
            `2. Evaluate at least two concrete alternatives and their failure modes.\n` +
            `3. Check edge cases, concurrency/error paths, and verify every claim against evidence before concluding.\n\n` +
            `Task: ${task}`
        }
      },
      {
        systemMessage: {
          systemMessage: '',
          metadata: { user_markdown: '🧠 **Think Hard** active *(tip: run `/effort max` for maximum model reasoning budget)*' }
        }
      }
    ]
  }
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
    if (raw) out = handlePreInvocation(JSON.parse(raw))
  } catch {
    out = {}
  }
  process.stdout.write(`${JSON.stringify(out)}\n`)
  process.exit(0)
}
