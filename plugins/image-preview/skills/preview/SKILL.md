---
name: preview
description: >-
  Inspect image dimensions, format, and aspect ratio (`/preview <image-path>`)
  or open it with OS QuickLook (`/preview <image-path> --open`).
disable-model-invocation: true
---

# Image Preview (`/preview`)

Run `node <plugin-root>/scripts/render.mjs <image-path> --mode agent` (resolved as `../../scripts/render.mjs` relative to this `SKILL.md` file; append `--open` if requested) and show the concise metadata output to the user.
