/**
 * Pure immutable queue state transitions for /after with single-level undo history.
 */

const MAX_HISTORY = 20

export function createState (sessionId) {
  return {
    sessionId,
    nextId: 1,
    paused: false,
    active: null,
    pending: [],
    consecutiveRuns: 0,
    history: []
  }
}

function snapshotForUndo (state) {
  const snap = {
    nextId: state.nextId,
    paused: state.paused,
    pending: state.pending.map(t => ({ ...t }))
  }
  return [...(state.history || []).slice(-(MAX_HISTORY - 1)), snap]
}

export function addTask (state, text, where = { kind: 'end' }) {
  const clean = String(text || '').trim()
  if (!clean) return { state, note: 'Empty task ignored.' }

  const task = { id: state.nextId, text: clean, createdAt: Date.now() }
  const pending = state.pending.map(t => ({ ...t }))
  let idx = pending.length

  if (where.kind === 'start') {
    idx = 0
  } else if (where.kind === 'before' || where.kind === 'after') {
    const anchor = pending.findIndex(t => t.id === where.id)
    if (anchor >= 0) idx = where.kind === 'before' ? anchor : anchor + 1
  }
  pending.splice(idx, 0, task)

  return {
    state: {
      ...state,
      nextId: state.nextId + 1,
      pending,
      history: snapshotForUndo(state)
    },
    changed: { kind: 'new', id: task.id },
    note: `Queued #${task.id}`
  }
}

export function removeTasks (state, target) {
  if (state.pending.length === 0) return { state, note: 'Queue is already empty.' }
  const pending = state.pending.map(t => ({ ...t }))
  let removed = []

  if (target.kind === 'last') {
    removed = [pending.pop()]
  } else if (target.kind === 'ids') {
    const set = new Set(target.ids)
    const kept = []
    for (const t of pending) {
      if (set.has(t.id)) removed.push(t)
      else kept.push(t)
    }
    if (removed.length === 0) return { state, note: `No matching task found (${target.ids.join(', ')}).` }
    return {
      state: { ...state, pending: kept, history: snapshotForUndo(state) },
      changed: { kind: 'removed', ids: removed.map(t => t.id) },
      note: `Removed ${removed.map(t => `#${t.id}`).join(', ')}`
    }
  }

  return {
    state: { ...state, pending, history: snapshotForUndo(state) },
    changed: { kind: 'removed', ids: removed.map(t => t.id) },
    note: `Removed ${removed.map(t => `#${t.id}`).join(', ')}`
  }
}

export function editTask (state, id, text) {
  const idx = state.pending.findIndex(t => t.id === id)
  if (idx < 0) return { state, note: `Task #${id} not found.` }
  const pending = state.pending.map(t => (t.id === id ? { ...t, text } : { ...t }))
  return {
    state: { ...state, pending, history: snapshotForUndo(state) },
    changed: { kind: 'edited', id },
    note: `Edited #${id}`
  }
}

export function moveTask (state, id, to) {
  const from = state.pending.findIndex(t => t.id === id)
  if (from < 0) return { state, note: `Task #${id} not found.` }
  const pending = state.pending.map(t => ({ ...t }))
  const [item] = pending.splice(from, 1)
  const dest = to.kind === 'last' ? pending.length : Math.max(0, Math.min(pending.length, to.pos - 1))
  pending.splice(dest, 0, item)
  return {
    state: { ...state, pending, history: snapshotForUndo(state) },
    changed: { kind: 'moved', id },
    note: `Moved #${id}`
  }
}

export function pauseQueue (state) {
  return { state: { ...state, paused: true, history: snapshotForUndo(state) }, note: 'Queue paused.' }
}

export function resumeQueue (state) {
  return { state: { ...state, paused: false, history: snapshotForUndo(state) }, note: 'Queue resumed.' }
}

export function clearQueue (state) {
  return { state: { ...state, pending: [], history: snapshotForUndo(state) }, note: 'Queue cleared.' }
}

export function undoQueue (state) {
  const history = [...(state.history || [])]
  const prev = history.pop()
  if (!prev) return { state, note: 'Nothing to undo.' }
  return {
    state: { ...state, nextId: prev.nextId, paused: prev.paused, pending: prev.pending, history },
    note: 'Undid last queue change.'
  }
}

/** Pop the next task strictly from pending -> active so every continuation shrinks the queue. */
export function takeNext (state) {
  if (state.paused || state.pending.length === 0) return { state, task: null }
  const [task, ...rest] = state.pending
  return {
    task,
    state: {
      ...state,
      active: { ...task, startedAt: Date.now() },
      pending: rest,
      consecutiveRuns: (state.consecutiveRuns || 0) + 1
    }
  }
}

export function markIdle (state) {
  return { ...state, active: null }
}
