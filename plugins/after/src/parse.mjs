/**
 * Command parser for /after and /before arguments.
 */

const MAX_RANGE_SPAN = 500
const MAX_TOTAL_IDS = 500

function parseIdList (spec) {
  const ids = []
  const seen = new Set()
  for (const token of spec.split(/[\s,]+/).filter(Boolean)) {
    const clean = token.replace(/^#/, '')
    const range = clean.match(/^(\d+)-(\d+)$/)
    if (range) {
      const start = Number(range[1])
      const end = Number(range[2])
      const lo = Math.min(start, end)
      const hi = Math.max(start, end)
      if (lo <= 0 || hi - lo > MAX_RANGE_SPAN) return []
      for (let i = lo; i <= hi; i++) {
        if (!seen.has(i)) {
          seen.add(i)
          ids.push(i)
          if (ids.length > MAX_TOTAL_IDS) return []
        }
      }
      continue
    }
    const n = Number(clean)
    if (!Number.isInteger(n) || n <= 0) return []
    if (!seen.has(n)) {
      seen.add(n)
      ids.push(n)
      if (ids.length > MAX_TOTAL_IDS) return []
    }
  }
  return ids
}

/**
 * Parse raw arguments after `/after` or `/before` into a typed queue operation.
 * @param {'after' | 'before'} cmd
 * @param {string} rawArgs
 */
export function parseCommand (cmd, rawArgs) {
  const input = String(rawArgs || '').trim()
  if (!input) return { type: 'list' }

  // Explicit literal escape: `-- <text>` (including multiline `--\n<text>`) always queues verbatim; bare `--` shows help.
  if (input === '--') return { type: 'help' }
  const litMatch = input.match(/^--\s+([\s\S]+)$/)
  if (litMatch) {
    return { type: 'add', text: litMatch[1].trim(), where: { kind: cmd === 'before' ? 'start' : 'end' } }
  }

  // Positional insert: `/after #2 <task>` or `/before #3 <task>`.
  const posMatch = input.match(/^#(\d+)\s+(.+)$/s)
  if (posMatch) {
    return {
      type: 'add',
      text: posMatch[2].trim(),
      where: { kind: cmd === 'before' ? 'before' : 'after', id: Number(posMatch[1]) }
    }
  }

  if (cmd === 'after') {
    const low = input.toLowerCase()
    if (low === 'list' || low === 'ls') return { type: 'list' }
    if (low === 'pause') return { type: 'pause' }
    if (low === 'resume') return { type: 'resume' }
    if (low === 'undo') return { type: 'undo' }
    if (low === 'clear') return { type: 'clear' }
    if (low === 'help' || low === '-h' || low === '--help') return { type: 'help' }

    const rmMatch = input.match(/^(?:rm|remove|del)\s+(.+)$/i)
    if (rmMatch) {
      const arg = rmMatch[1].trim().toLowerCase()
      if (arg === 'all') return { type: 'clear' }
      if (arg === 'last') return { type: 'rm', target: { kind: 'last' } }
      const ids = parseIdList(arg)
      if (ids.length > 0) return { type: 'rm', target: { kind: 'ids', ids } }
    }

    const editMatch = input.match(/^edit\s+#?(\d+)\s+(.+)$/is)
    if (editMatch) {
      return { type: 'edit', id: Number(editMatch[1]), text: editMatch[2].trim() }
    }

    const topMatch = input.match(/^top\s+#?(\d+)$/i)
    if (topMatch) {
      return { type: 'mv', id: Number(topMatch[1]), to: { kind: 'pos', pos: 1 } }
    }

    const mvMatch = input.match(/^(?:mv|move)\s+#?(\d+)\s+(last|#?\d+)$/i)
    if (mvMatch) {
      const id = Number(mvMatch[1])
      const dest = mvMatch[2].toLowerCase()
      return {
        type: 'mv',
        id,
        to: dest === 'last' ? { kind: 'last' } : { kind: 'pos', pos: Number(dest.replace('#', '')) }
      }
    }
  }

  return { type: 'add', text: input, where: { kind: cmd === 'before' ? 'start' : 'end' } }
}
