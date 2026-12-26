---
name: think-hard
description: >-
  Run a task with deep structured reasoning, explicit trade-off analysis, and
  invariant verification (optionally delegating to the pro-tier deep-thinker agent).
disable-model-invocation: true
---

# Think Hard

Analyze the user's request with maximum rigor:
1. List invariants, assumptions, and failure modes before taking action.
2. Compare concrete alternatives and justify the selected path.
3. For complex architectural reviews, delegate a second opinion to the `deep-thinker` (`model: pro`) subagent.
4. Verify outputs against tests or evidence before concluding.
