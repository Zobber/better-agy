# Image Preview

Antigravity native adaptation of `image-preview` from `midudev/better-claude`.

## What it does
- Pure-Node zero-dependency binary header parser for **PNG, JPEG, GIF, WebP, and SVG** (extracts format, dimensions, aspect ratio, and file size).
- Inside `agy` (`/preview <path> [--open]`): outputs concise metadata + clickable `file://` link (never floods model context with raw base64 escape codes), and opens OS QuickLook/preview with `--open`.
- Directly in a real terminal (`better-agy preview <path>`): renders inline via Kitty (Ghostty/WezTerm/Kitty) or iTerm2 graphics protocols when supported.

## Install
```bash
agy plugin install ./plugins/image-preview
```
