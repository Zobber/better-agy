# Image Preview

Antigravity native adaptation of `image-preview` from `midudev/better-claude`.

> **Platform note (no hover popups):** Unlike Claude Code, Antigravity (`agy`) does not expose a plugin/hook API for TUI mouse-hover events or floating popup overlays over pasted `[Image]` chips. For native inline image rendering in chat, use the Web UI (`agy --hub`).

## What it does
- **Automatic pasted-image cards (`PreInvocation`):** Detects newly pasted images in `<artifactDirectoryPath>/.user_uploaded/` and displays a zero-context `user_markdown` card once per image with a clickable `file://` link, format, dimensions, aspect ratio, file size, and QuickLook command.
- **Zero-dependency header parser:** Parses **PNG, JPEG, GIF, WebP, and SVG** binary headers directly in Node.js (no external dependencies).
- **Inside `agy` (`/preview <path> [--open]`):** Outputs concise metadata + clickable `file://` link (never floods model context with raw base64 escape codes), and opens non-symlink raster images (`PNG`, `JPEG`, `GIF`, `WebP`) in OS QuickLook/default viewer with `--open`.
- **Directly in a real terminal (`better-agy preview <path>`):** Renders inline via Kitty (Ghostty/WezTerm/Kitty, PNG) or iTerm2 (PNG/JPEG/GIF/WebP) graphics protocols when attached to a TTY.

## Install
```bash
agy plugin install ./plugins/image-preview
```
