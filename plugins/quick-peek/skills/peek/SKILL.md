---
name: peek
description: >-
  Preview file metadata and numbered lines (including `file:line` centered
  slices), or reveal a file in Finder / Explorer (Windows & WSL) / `xdg-open`
  (`/peek <path[:line|-end]> [start-end] [--open]`).
disable-model-invocation: true
---

# Quick Peek (`/peek`)

Run `node <plugin-root>/scripts/cli.mjs` (resolved as `../../scripts/cli.mjs` relative to this `SKILL.md` file) with the user's file target (`path`, `path:line`, or `path:start-end`), optional line range (`start-end`), or `--open`, then display the snippet clearly.
