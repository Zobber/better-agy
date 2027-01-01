#!/usr/bin/env node
/**
 * PreInvocation hook for use-flash.
 * Contract: reads camelCase PreInvocation JSON on stdin, emits injectSteps JSON on stdout.
 * Triggers on a single leading `_` (ignoring `__`, code identifiers like `_app.tsx`/`_foo_bar`, and already-Flash agents).
 */
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const MARK = '_'
const MAX_STDIN_BYTES = 2 * 1024 * 1024
// Avoid hijacking code identifiers (_app.tsx, _private_var) or Markdown italics (_emphasis_),
// while still allowing sentence-final periods like `_summarize.`.
const CODE_OR_ITALIC_RE = /^_[A-Za-z0-9]+(?:(?:\.[A-Za-z0-9_.-]*[A-Za-z0-9]|_[A-Za-z0-9_.-]*)|_)(?=$|\s|[.,:;!?)\]}])/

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

/**
 * Check whether user input uses the single `_` fast-turn prefix and build hook output.
 * @param {{ lastUserInput?: string, invocationNum?: number | string, modelName?: string, model?: string | { id?: string, name?: string, displayName?: string, display_name?: string }, agentName?: string }} payload
 */
export function handlePreInvocation (payload) {
  // Only fire on the first model call of a turn to avoid re-delegating after subagent results.
  if (Number(payload?.invocationNum) > 0) return {}

  const modelHint = String(
    payload?.modelName ||
    payload?.model?.id ||
    payload?.model?.name ||
    payload?.model?.displayName ||
    payload?.model?.display_name ||
    (typeof payload?.model === 'string' ? payload.model : '') ||
    ''
  )
  const agentHint = String(payload?.agentName || '')
  // Prevent self-delegation recursion when already running as flash-worker or on flash_lite.
  if (/flash[\s_-]?lite/i.test(modelHint) || /flash-worker/i.test(agentHint)) return {}

  const raw = typeof payload?.lastUserInput === 'string' ? payload.lastUserInput : ''
  if (!raw.startsWith(MARK) || raw.startsWith(MARK + MARK)) return {}
  if (CODE_OR_ITALIC_RE.test(raw)) return {}

  const task = raw.slice(MARK.length).trim()
  if (!task || task.startsWith(MARK)) return {}

  return {
    injectSteps: [
      {
        systemMessage: {
          // Reference the user's message rather than re-embedding untrusted prompt text into systemMessage.
          systemMessage:
            'The user prefixed this turn with `_` (Use Flash). Immediately call `invoke_subagent` with `TypeName: "flash-worker"` and `Model: "flash_lite"` for the user\'s latest message (stripping only the leading `_` prefix), then present its answer concisely without redoing the work yourself.'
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
    const raw = readStdinBounded()
    if (raw) out = handlePreInvocation(JSON.parse(raw))
  } catch {
    out = {}
  }
  process.stdout.write(`${JSON.stringify(out)}\n`)
  process.exit(0)
}
