# Commit

Interactive `/commit` workflow for Antigravity (`agy`), inspired by `midudev/better-claude`.

## What it does
1. Inspects your current git branch, status, diff, and recent commit style.
2. Asks whether to **Commit + push (Recommended)**, **Commit only**, or **Commit on a new branch**.
3. Splits changes into logical groups, skips `.env*` and secrets, writes concise Conventional Commits (`type(scope): summary`), and strips any AI attribution trailers.

## Install
```bash
agy plugin install ./plugins/commit
```

## Usage
- Run `/commit` in chat (or `/commit --lang es` for a single turn), or delegate via the bundled `committer` fast subagent.
- Persist a default commit language via `/commit lang <en|es|auto>` (default: `en`).
