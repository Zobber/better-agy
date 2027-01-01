---
name: flash
description: >-
  Run a lightweight task quickly on the bundled flash-worker (flash_lite)
  subagent without changing the session's primary model.
disable-model-invocation: true
---

# Flash Turn

Delegate the user's request immediately to the `flash-worker` subagent (`model: flash_lite`) using `invoke_subagent`, then return its answer directly with no redundant commentary.
