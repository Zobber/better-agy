# Use Flash

Antigravity native equivalent of `use-haiku` from `midudev/better-claude`.

> **Platform note:** `agy` `PreInvocation` hooks cannot swap the parent session's active model before the call. Prefixing `_` routes the first model step once (`invocationNum === 0`) to delegate to `flash-worker` (`flash_lite`) via `invoke_subagent`. For zero parent-model overhead, start a session directly with `agy --agent flash-worker`.

## What it does
- Prefix any prompt with `_` (for example `_summarize the last commit`) to delegate that turn to the bundled `flash-worker` (`model: flash_lite`) subagent without changing your default session model.
- Ignores double underscores (`__init__.py`), code identifiers (`_app.tsx`, `_private_var`), Markdown italics (`_emphasis_`), nested `_ _...`, and lone `_`.
- Also ships `/flash <task>` and `agy --agent flash-worker` for dedicated fast sessions.

## Install
```bash
agy plugin install ./plugins/use-flash
```
