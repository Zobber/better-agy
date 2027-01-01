# Commit

Interactive `/commit` workflow for Antigravity (`agy`), inspired by `midudev/better-claude`.

## What it does
1. Inspects your current git branch, status, diff (excluding `.env*` at any depth, with `--no-ext-diff --no-textconv`), and recent commits (with full hashes for reverts).
2. Asks whether to **Commit + push (Recommended)**, **Commit only**, or **Commit on a new branch**.
3. Splits changes into logical groups, stages literal paths (`git --literal-pathspecs add --`), skips `.env*` and secrets, writes concise Conventional Commits (`feat`, `fix`, `perf`, `refactor`, `style`, `docs`, `test`, `ci`, `build`, `chore`, `revert`), and strips any AI attribution trailers.

## Install
```bash
agy plugin install ./plugins/commit
```

## Usage
- Run `/commit` in chat (or `/commit --lang es` for a single turn), or delegate via the bundled `committer` fast subagent.
- Inspect or persist the default commit language via `/commit status` and `/commit lang <en|es|auto|bcp47-code>` (default: `en`).
