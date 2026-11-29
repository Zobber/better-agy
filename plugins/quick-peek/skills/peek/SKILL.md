---
name: peek
description: >-
  Preview file metadata and numbered lines, or reveal a file in Finder / the OS
  file manager (`/peek <path> [start-end] [--open]`).
disable-model-invocation: true
---

# Quick Peek (`/peek`)

Run `node <plugin-root>/scripts/cli.mjs` (resolved as `../../scripts/cli.mjs` relative to this `SKILL.md` file) with the user's file path and optional line range (`start-end`) or `--open`, then display the snippet clearly.
