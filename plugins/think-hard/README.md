# Think Hard

Antigravity native adaptation of `think-hard` from `midudev/better-claude`.

## What it does
- Prefix any prompt with `+` (for example `+refactor the auth state machine`) to inject a strict deep-reasoning protocol (problem decomposition, invariant checks, edge-case audit, and verification before concluding).
- Ignores `++` expressions and lone `+`.
- Displays a zero-token inline badge reminding you of `/effort max` when maximum reasoning budget is desired.
- Includes `/think-hard` and the `deep-thinker` (`model: pro`) custom agent.

## Install
```bash
agy plugin install ./plugins/think-hard
```
