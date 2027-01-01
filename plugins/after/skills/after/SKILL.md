---
name: after
description: >-
  Manage the non-steering /after prompt queue (append, list, edit, reorder,
  remove, pause, resume, undo, clear).
disable-model-invocation: true
---

# After Queue (`/after`)

If the `PreInvocation` hook did not intercept this command directly, run `node <plugin-root>/scripts/cli.mjs after <args>` (resolved as `../../scripts/cli.mjs` relative to this `SKILL.md` file) and show its output verbatim without executing the queued task immediately.
