#!/usr/bin/env node
/**
 * PreInvocation hook for think-hard.
 * Contract: reads camelCase PreInvocation JSON on stdin, emits injectSteps JSON on stdout.
 * Triggers on a single leading `+` (ignoring `++`, numeric `+1`, and operators like `+=`).
 */
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const MARK = '+'
const MAX_STDIN_BYTES = 2 * 1024 * 1024
// Avoid triggering on numbers/phone/decimal prefixes (+1, +.5, +44) or assignment/math operators (+=, +-).
const NON_PROMPT_PLUS_RE = /^\+[\d.=<>!/*&|%-]/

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
 * Detect single `+` prefix and inject a structured deep-reasoning protocol.
 * @param {{ lastUserInput?: string, invocationNum?: number | string, modelName?: string, model?: string | { id?: string, name?: string, displayName?: string, display_name?: string } }} payload
 */
export function handlePreInvocation (payload) {
  // Only inject once per user turn; later tool-followup invocations already see this context.
  if (Number(payload?.invocationNum) > 0) return {}

  const raw = typeof payload?.lastUserInput === 'string' ? payload.lastUserInput : ''
  if (!raw.startsWith(MARK) || raw.startsWith(MARK + MARK)) return {}
  if (NON_PROMPT_PLUS_RE.test(raw)) return {}

  const task = raw.slice(MARK.length).trim()
  if (!task || task.startsWith(MARK)) return {}

  const modelHint = String(
    payload?.modelName ||
    payload?.model?.id ||
    payload?.model?.name ||
    payload?.model?.displayName ||
    payload?.model?.display_name ||
    (typeof payload?.model === 'string' ? payload.model : '') ||
    ''
  )
  const onFlash = /flash/i.test(modelHint)
  const escalateNote = onFlash
    ? '\n4. You are currently on a Flash model; consider delegating deep architectural/root-cause reasoning to `deep-thinker` (`TypeName: "deep-thinker"`, `Model: "pro"`) via `invoke_subagent`.'
    : ''
  const badge = onFlash
    ? '🧠 **Think Hard** active *(on Flash — consider delegating to `deep-thinker` (`pro`) or running `/effort max`)*'
    : '🧠 **Think Hard** active *(tip: run `/effort max` for maximum model reasoning budget)*'

  return {
    injectSteps: [
      {
        systemMessage: {
          // Reference the user's message rather than re-embedding untrusted prompt text into systemMessage.
          systemMessage:
            'Think Hard mode is active for this turn. Before acting or answering the user\'s latest message (ignoring the leading `+` prefix):\n' +
            '1. Decompose the problem and state the invariants and constraints explicitly.\n' +
            '2. Evaluate at least two concrete alternatives and their failure modes.\n' +
            `3. Check edge cases, concurrency/error paths, and verify every claim against evidence before concluding.${escalateNote}`
        }
      },
      {
        systemMessage: {
          systemMessage: '',
          metadata: { user_markdown: badge }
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
