# Time Machine

Automatic turn-by-turn git working-tree snapshots for Antigravity (`agy`), inspired by `midudev/better-claude` (Time Machine by DiegoMarty).

## How it works
- Uses a per-session isolated `GIT_INDEX_FILE` and stores commits under `refs/time-machine/` — your `HEAD`, branches, and staging area are never touched.
- Captures tracked, modified, and untracked non-ignored files after every turn that edits files or runs shell commands.
- Refuses to overwrite untracked gitignored files (`MoveBlocked`).
- Every `/timeline <id>` (or `/timeline goto <id>`) creates a safety snapshot first, so `/timeline undo` always brings you back.

## Install
```bash
agy plugin install ./plugins/time-machine
```

## Usage
- `/timeline` — list all snapshots for the current repo/session
- `/timeline <id>` — jump working tree to snapshot `#<id>`
- `/timeline undo` — revert the last jump
- `/timeline prune [days]` — remove old snapshot refs (default 14 days)
