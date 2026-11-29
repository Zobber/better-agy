# Quick Peek

Antigravity native adaptation of `quick-peek` from `midudev/better-claude`.

## What it does
- After each turn (`PostInvocation`), scans the model's reply for existing workspace file paths and displays a compact zero-context `user_markdown` card with clickable `file://` links, line counts, and file sizes.
- Ships `/peek <path> [start-end] [--open]` to preview numbered code snippets or reveal any file in Finder / your OS file manager.

## Install
```bash
agy plugin install ./plugins/quick-peek
```
