---
name: commit
description: >-
  Create semantic Conventional Commits from current git changes. Asks whether to
  commit and push, commit only, or commit on a new branch, then splits changes
  into logical commits without AI attribution trailers.
disable-model-invocation: true
---

# Commit Workflow

If the user invoked `/commit lang <en|es|auto|code>` or `/commit status`, run `node <plugin-root>/scripts/config.mjs` (resolved as `../../scripts/config.mjs` relative to this `SKILL.md` file) with those arguments, return its output, and stop.

1. Inspect the repository state and saved language preference in a single command (replacing `<plugin-root>/scripts/config.mjs` with the resolved path of `../../scripts/config.mjs` relative to this `SKILL.md` file):
   ```bash
   git branch --show-current && echo "---LANG---" && (node "<plugin-root>/scripts/config.mjs" status 2>/dev/null || echo "commit: language=en") && echo "---STATUS---" && git status --short && echo "---DIFF---" && (git diff HEAD 2>/dev/null || git diff --cached) && echo "---LOG---" && (git log --oneline -10 2>/dev/null || true)
   ```
   If there are no changes to commit, report that clearly and stop.

2. Ask the user with `ask_question` (single choice, header "Commit") what to do with these changes, using these exact three options in order:
   - **Commit + push (Recommended)**: commit on the current branch, then push it.
   - **Commit only**: commit on the current branch, no push.
   - **Commit on a new branch**: create a branch (`type/short-summary`), commit there, then push it.

   If interactive questioning is unavailable (e.g., headless `-p` mode), default to **Commit + push**.

3. Branch rules:
   - Never switch or create a branch unless the user chose **Commit on a new branch**.
   - If they did, create it first with `git switch -c <type/short-summary>`.

4. Split changes into logical groups (one commit per concern):
   - If unrelated files or any `.env*` / secret files are already staged, run `git reset` first so each commit contains only its intended files.
   - Never stage `.env*`, private keys, credentials, or tokens.
   - Determine commit message language:
     - If the user passed `--lang <code>` in this turn, use that language.
     - Otherwise use the saved `language` from `scripts/config.mjs` (default: `en`).
     - If `language=auto`, match the language of recent commits (defaulting to English if no history exists).
   - For each group:
     1. Stage only that group's files with `git add -- <files...>`.
     2. Write Conventional Commits in the selected language: `type(scope): summary` (`feat`, `fix`, `refactor`, `style`, `docs`, `test`, `chore`, `build`), imperative mood, <= 72 characters. Add a body only if the *why* is not obvious.
     3. Never include `Co-Authored-By`, "Generated with...", or AI/session attribution trailers.

5. Unless **Commit only** was selected, push to the branch's tracked upstream remote (`git rev-parse --abbrev-ref --symbolic-full-name @{u}` remote, falling back to `origin`): `git push -u <remote> HEAD`. If there is no remote or the push fails, report the error clearly and stop.

6. Finish with a concise list of created commits (short SHA + subject), the branch name, and the push result.
