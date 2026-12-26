# After

Non-steering prompt queue for Antigravity (`agy`), inspired by `midudev/better-claude`.

> **Platform note:** `agy` `Stop` hooks run only after a turn finishes cleanly (`NO_TOOL_CALL`, `fullyIdle !== false`) and cannot steer a running turn mid-flight; the 20-turn cap guards against accidental infinite loops.

## Usage
| Command | Action |
| --- | --- |
| `/after <task>` | Append a task to run after the current turn |
| `/before <task>` | Prepend a task to run next |
| `/after -- <text>` | Queue text starting with a reserved word (`rm`, `list`, `edit`, etc.) |
| `/after #2 <task>` / `/before #2 <task>` | Insert right after / before task `#2` |
| `/after list` | Display the current queue |
| `/after rm <N\|N-M\|last\|all>` | Remove queued tasks |
| `/after edit <N> <text>` | Rewrite a queued task |
| `/after mv <N> <pos\|last>` / `/after top <N>` | Reorder queued tasks |
| `/after pause` / `/after resume` | Hold or resume draining |
| `/after undo` / `/after clear` | Undo last mutation / clear queue |

## How it works
- `PreInvocation` intercepts `/after` and `/before` directly, updates the queue in `PLUGIN_DATA`, shows an inline `user_markdown` card, and terminates before calling the model (0 tokens).
- `Stop` drains queued tasks cleanly one by one after `NO_TOOL_CALL` completions (guarded by strict queue consumption and a 20-turn consecutive safety cap).

## Install
```bash
agy plugin install ./plugins/after
```
