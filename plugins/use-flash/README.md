# Use Flash

Antigravity native equivalent of `use-haiku` from `midudev/better-claude`.

## What it does
- Prefix any prompt with `_` (for example `_summarize the last commit`) to delegate that turn to the bundled `flash-worker` (`model: flash_lite`) subagent without changing your default session model.
- Ignores double underscores (`__init__.py`) and lone `_`.
- Also ships `/flash <task>` and `agy --agent flash-worker` for dedicated fast sessions.

## Install
```bash
agy plugin install ./plugins/use-flash
```
