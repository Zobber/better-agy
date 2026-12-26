/**
 * Pure snapshot state-graph helpers and timeline formatting for Time Machine.
 */

/** Return the set of state IDs on the ancestor chain from `cursor` back to root. */
export function lineOf (states, cursor) {
  const line = new Set()
  if (cursor === null || cursor === undefined) return line
  const parentOf = new Map(states.map(s => [s.id, s.parent]))
  let id = cursor
  while (id !== null && id !== undefined && !line.has(id)) {
    line.add(id)
    id = parentOf.get(id) ?? null
  }
  return line
}

/** Monotonic next snapshot ID derived from existing states. */
export function nextId (states) {
  return states.reduce((max, s) => Math.max(max, Number(s.id) || 0), 0) + 1
}

/** Format a human-readable snapshot timeline showing active cursor (`●`) and ancestors (`│`). */
export function formatTimeline (session) {
  const states = session?.states || []
  if (states.length === 0) return 'No Time Machine snapshots recorded for this session yet.\n'

  const activeLine = lineOf(states, session.cursor)
  const lines = ['Time Machine Timeline:', '']
  for (const s of states) {
    const marker = s.id === session.cursor ? '●' : activeLine.has(s.id) ? '│' : '○'
    const ts = Number.isFinite(Number(s.at)) ? Number(s.at) : Date.now()
    const time = new Date(ts).toISOString().slice(11, 19)
    const diff = s.filesChanged > 0 ? ` (${s.filesChanged} file${s.filesChanged === 1 ? '' : 's'})` : ''
    lines.push(`  ${marker} #${s.id}  [${time} UTC]  ${s.label}${diff}`)
  }
  lines.push('', 'Use `/timeline <id>` to restore or `/timeline undo` to revert the last jump.')
  return `${lines.join('\n')}\n`
}
