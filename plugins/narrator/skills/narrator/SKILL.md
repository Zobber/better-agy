---
name: narrator
description: >-
  Toggle or configure voice narration after each agy turn (`/narrator`,
  `/narrator on|off|status|voice <name>|rate <wpm>|max-chars <100-2000>|test`).
disable-model-invocation: true
---

# Narrator (`/narrator`)

Run `node <plugin-root>/scripts/cli.mjs` (resolved as `../../scripts/cli.mjs` relative to this `SKILL.md` file) passing the user's arguments (or `toggle` if no arguments were given), and report the result concisely.
