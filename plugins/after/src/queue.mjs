/**
 * Pure immutable queue state transitions for /after with bounded undo history (20 levels).
 */

const MAX_HISTORY = 20
const MAX_PENDING = 100
const MAX_TASK_CHARS = 8192

export function createState (sessionId) {
  return {
    sessionId,
    nextId: 1,
    paused: false,
    capReached: false,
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
  return [...(Array.isArray(state.history) ? state.history : []).slice(-(MAX_HISTORY - 1)), snap]
}

export function addTask (state, text, where = { kind: 'end' }) {
  const clean = String(text || '').trim()
  if (!clean) return { state, note: 'Empty task ignored.', readOnly: true }
  if (state.pending.length >= MAX_PENDING) {
    return { state, note: `Queue full (max ${MAX_PENDING} pending tasks).`, readOnly: true }
  }
  const bounded = clean.length > MAX_TASK_CHARS ? clean.slice(0, MAX_TASK_CHARS) : clean

  const task = { id: state.nextId, text: bounded, createdAt: Date.now() }
  const pending = state.pending.map(t => ({ ...t }))
  let idx = pending.length
  let note = `Queued #${task.id}`

  if (where.kind === 'start') {
    idx = 0
  } else if (where.kind === 'before' || where.kind === 'after') {
    const anchor = pending.findIndex(t => t.id === where.id)
    if (anchor >= 0) {
      idx = where.kind === 'before' ? anchor : anchor + 1
    } else {
      idx = where.kind === 'before' ? 0 : pending.length
      note = `Queued #${task.id} (#${where.id} not found)`
    }
  }
  pending.splice(idx, 0, task)

  return {
    state: {
      ...state,
      nextId: state.nextId + 1,
      pending,
      history: snapshotForUndo(state)
    },
    note
  }
}

export function removeTasks (state, target) {
  if (state.pending.length === 0) return { state, note: 'Queue is already empty.', readOnly: true }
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
    if (removed.length === 0) return { state, note: `No matching task found (${target.ids.join(', ')}).`, readOnly: true }
    return {
      state: { ...state, pending: kept, history: snapshotForUndo(state) },
      note: `Removed ${removed.map(t => `#${t.id}`).join(', ')}`
    }
  }

  return {
    state: { ...state, pending, history: snapshotForUndo(state) },
    note: `Removed ${removed.map(t => `#${t.id}`).join(', ')}`
  }
}

export function editTask (state, id, text) {
  const clean = String(text || '').trim()
  if (!clean) return { state, note: 'Empty task ignored.', readOnly: true }
  const idx = state.pending.findIndex(t => t.id === id)
  if (idx < 0) return { state, note: `Task #${id} not found.`, readOnly: true }
  const bounded = clean.length > MAX_TASK_CHARS ? clean.slice(0, MAX_TASK_CHARS) : clean
  const pending = state.pending.map(t => (t.id === id ? { ...t, text: bounded } : { ...t }))
  return {
    state: { ...state, pending, history: snapshotForUndo(state) },
    note: `Edited #${id}`
  }
}

export function moveTask (state, id, to) {
  const from = state.pending.findIndex(t => t.id === id)
  if (from < 0) return { state, note: `Task #${id} not found.`, readOnly: true }
  const pending = state.pending.map(t => ({ ...t }))
  const [item] = pending.splice(from, 1)
  const dest = to.kind === 'last' ? pending.length : Math.max(0, Math.min(pending.length, to.pos - 1))
  pending.splice(dest, 0, item)
  return {
    state: { ...state, pending, history: snapshotForUndo(state) },
    note: `Moved #${id}`
  }
}

export function pauseQueue (state) {
  if (state.paused) return { state, note: 'Queue already paused.', readOnly: true }
  return { state: { ...state, paused: true, history: snapshotForUndo(state) }, note: 'Queue paused.' }
}

export function resumeQueue (state) {
  if (!state.paused && !state.capReached) return { state, note: 'Queue already running.', readOnly: true }
  return {
    state: { ...state, paused: false, capReached: false, consecutiveRuns: 0, history: snapshotForUndo(state) },
    note: 'Queue resumed.'
  }
}

export function clearQueue (state) {
  if (state.pending.length === 0) return { state, note: 'Queue is already empty.', readOnly: true }
  return { state: { ...state, pending: [], history: snapshotForUndo(state) }, note: 'Queue cleared.' }
}

function retireFromHistory (history, id) {
  if (!Array.isArray(history) || id == null) return Array.isArray(history) ? history : []
  return history.map(snap => ({
    ...snap,
    pending: Array.isArray(snap?.pending) ? snap.pending.filter(t => t?.id !== id) : []
  }))
}

export function undoQueue (state) {
  const history = [...(Array.isArray(state.history) ? state.history : [])]
  const prev = history.pop()
  if (!prev) return { state, note: 'Nothing to undo.', readOnly: true }
  const activeId = Number(state.active?.id) || 0
  const pending = (Array.isArray(prev.pending) ? prev.pending : []).filter(t => t?.id !== activeId)
  // Keep nextId monotonic so retired or finished task IDs are never reused after undo.
  const nextId = Math.max(Number(state.nextId) || 1, Number(prev.nextId) || 1, activeId + 1)
  return {
    state: { ...state, nextId, paused: Boolean(prev.paused), capReached: false, pending, history },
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
      consecutiveRuns: (state.consecutiveRuns || 0) + 1,
      // Retire started task from undo snapshots so undo can never replay a task already dispatched.
      history: retireFromHistory(state.history, task.id)
    }
  }
}

export function markIdle (state) {
  const finishedId = state.active?.id
  return {
    ...state,
    active: null,
    history: retireFromHistory(state.history, finishedId)
  }
}
