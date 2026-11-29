#!/usr/bin/env node
/**
 * PreInvocation hook for use-flash.
 * Contract: reads camelCase PreInvocation JSON on stdin, emits injectSteps JSON on stdout.
 * Triggers on a single leading `_` (ignoring `__` identifiers and lone `_`).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MARK = '_'

/**
 * Check whether user input uses the single `_` fast-turn prefix and build hook output.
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
            `The user prefixed this turn with \`_\` (Use Flash). Immediately delegate the following request to the \`flash-worker\` subagent (\`model: flash_lite\`) via \`invoke_subagent\` and present its answer concisely without redoing the work yourself:\n\n${task}`
        }
      },
      {
        // Empty systemMessage + user_markdown renders an inline UI badge costing zero model tokens.
        systemMessage: {
          systemMessage: '',
          metadata: { user_markdown: '⚡ **Flash turn** — delegating to `flash-worker` (`flash_lite`)' }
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
