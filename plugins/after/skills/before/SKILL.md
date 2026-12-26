---
name: before
description: >-
  Prepend a task to the front of the /after prompt queue so it runs right after
  the current turn finishes.
disable-model-invocation: true
---

# Before Queue (`/before`)

If the `PreInvocation` hook did not intercept this command directly, run `node <plugin-root>/scripts/cli.mjs before <args>` (resolved as `../../scripts/cli.mjs` relative to this `SKILL.md` file) and show its output verbatim without executing the queued task immediately.
