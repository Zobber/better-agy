# Quick Peek

Antigravity native adaptation of `quick-peek` from `midudev/better-claude`.

> **Platform note:** Unlike Claude Code, `agy`'s TUI does not expose mouse-hover popup overlays for file paths, so `quick-peek` uses zero-context clickable `PostInvocation` cards plus `/peek`.

## What it does
- After each turn (`PostInvocation`), scans the model's reply for existing workspace file paths (including root dotfiles like `.gitignore`, hidden folders like `.github/`, and `:line` / `:start-end` references) and displays a compact zero-context `user_markdown` card with clickable `file://` (`#L<n>`) links, line counts, and file sizes.
- Ships `/peek <path[:line|-end]> [start-end] [--open]` to preview numbered code snippets (centered around `:line`) or reveal any file in Finder, Explorer (Windows & WSL), or `xdg-open`.

## Install
```bash
agy plugin install ./plugins/quick-peek
```
