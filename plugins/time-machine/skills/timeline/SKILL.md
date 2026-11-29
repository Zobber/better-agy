---
name: timeline
description: >-
  Inspect or restore Time Machine git snapshots taken before and after agent
  turns. Supports `/timeline`, `/timeline <id>`, `/timeline undo`, and `/timeline prune [days]`.
disable-model-invocation: true
---

# Time Machine (`/timeline`)

Run the bundled CLI script `../../scripts/cli.mjs` (relative to this `SKILL.md` file) with Node.js:
- No arguments or `list`: `node <plugin-root>/scripts/cli.mjs list`
- Jump to snapshot ID: `node <plugin-root>/scripts/cli.mjs goto <id>`
- Undo last jump: `node <plugin-root>/scripts/cli.mjs undo`
- Prune old refs: `node <plugin-root>/scripts/cli.mjs prune [days]`

Display the script's output clearly to the user. If `MoveBlocked` is reported, explain which gitignored files would have been overwritten and do not force-overwrite them.
