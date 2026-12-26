/**
 * Markdown card renderer for zero-token user_markdown queue updates.
 */

export function renderHelp () {
  return [
    '**After Queue Commands**',
    '- `/after <task>` · append to queue',
    '- `/before <task>` · prepend to front',
    '- `/after -- <text>` · queue text starting with a reserved word',
    '- `/after #N <task>` / `/before #N <task>` · insert relative to `#N`',
    '- `/after list` · show queue',
    '- `/after rm <N|N-M|last|all>` · remove tasks',
    '- `/after edit <N> <text>` · rewrite task',
    '- `/after mv <N> <pos|last>` · `/after top <N>` · reorder',
    '- `/after pause` · `/after resume` · `/after undo` · `/after clear`'
  ].join('\n')
}

export function renderCard (state, note = '') {
  const header = state.capReached
    ? '⏸ **After Queue (paused: 20-turn safety cap reached — run `/after resume` to continue)**'
    : (state.paused ? '⏸ **After Queue (paused)**' : '📋 **After Queue**')
  const lines = [note ? `${header} — ${note}` : header]

  if (state.active) {
    lines.push(`- ▶ \`#${state.active.id}\` ${state.active.text}`)
  }
  if (state.pending.length === 0) {
    lines.push('- *(no pending tasks)*')
  } else {
    for (const task of state.pending) {
      lines.push(`- \`#${task.id}\` ${task.text}`)
    }
  }
  return lines.join('\n')
}
