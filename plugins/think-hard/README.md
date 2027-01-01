# Think Hard

Antigravity native adaptation of `think-hard` from `midudev/better-claude`.

> **Platform note:** `agy` `PreInvocation` hooks cannot programmatically change the active `model` or reasoning `effort` level. The hook injects the protocol once per turn (`invocationNum === 0`), recommends `/effort max`, and nudges delegation to `deep-thinker` (`pro`) when running on a Flash model.

## What it does
- Prefix any prompt with `+` (for example `+refactor the auth state machine`) to inject a strict deep-reasoning protocol (problem decomposition, invariant checks, edge-case audit, and verification before concluding).
- Ignores `++` expressions, numeric `+1`/operator prefixes (`+=`), and lone `+`.
- Displays a zero-token inline badge reminding you of `/effort max` when maximum reasoning budget is desired.
- Includes `/think-hard` and the `deep-thinker` (`model: pro`) custom agent (usable directly via `agy --agent deep-thinker`).

## Install
```bash
agy plugin install ./plugins/think-hard
```
