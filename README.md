<div align="center">

<img src="https://zobber.github.io/better-agy/favicon.svg" alt="better-agy logo" width="84" height="84" />

# better-agy

**Native plugins, lifecycle hooks, subagents, and composable terminal meters for Google Antigravity (`agy-cli`).**

[![Interactive Catalog](https://img.shields.io/badge/catalog-zobber.github.io%2Fbetter--agy-38bdf8?style=flat-square)](https://zobber.github.io/better-agy/)
[![Version](https://img.shields.io/badge/version-0.2.4-a78bfa?style=flat-square)](CHANGELOG.md)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22-22c55e?style=flat-square)](package.json)
[![Dependencies](https://img.shields.io/badge/dependencies-0-f59e0b?style=flat-square)](package.json)
[![License](https://img.shields.io/badge/license-MIT-94a3b8?style=flat-square)](LICENSE)

[Interactive Catalog](https://zobber.github.io/better-agy/) · [Install](#install) · [Plugins](#plugins) · [CLI](#cli) · [Auto-Updates](#auto-updates) · [Changelog](CHANGELOG.md)

</div>

```text
quota 7d ██████░░ 78% (2d3h) · 5h ███░░░░░ 42% (2h37m) · ↑1.4k ↓380 c6.2k Σ18.4k/4.2k · after ▶ +2 · ⏱ 4 · 🔊 narrator · ctx ██████░░░░ 62% · /compact
```

Built for Node.js 22+ with **zero runtime dependencies**. Every plugin passes `agy plugin validate --strict` and installs standalone.

## Install

### Paste into `agy`

```text
Install better-agy from https://github.com/Zobber/better-agy by running:

curl -fsSL https://raw.githubusercontent.com/Zobber/better-agy/main/install.sh | sh -s -- all --statusline

Then run `agy plugin list` to verify and remind me to restart agy.
```

### Terminal

```bash
# All 11 plugins + statusLine
curl -fsSL https://raw.githubusercontent.com/Zobber/better-agy/main/install.sh | sh

# Selected plugins + statusLine + window title
curl -fsSL https://raw.githubusercontent.com/Zobber/better-agy/main/install.sh | sh -s -- commit time-machine context-meter token-meter sub-meter --statusline --title
```

### Single plugin

```bash
git clone https://github.com/Zobber/better-agy.git
agy plugin install ./better-agy/plugins/time-machine
```

## Plugins

| Plugin | Kind | Summary | Docs |
| --- | --- | --- | --- |
| **Commit** | Full | Interactive `/commit` that splits changes into Conventional Commits with no AI trailers. | [`plugins/commit`](plugins/commit/README.md) |
| **Time Machine** | Full | Per-turn git snapshots in an isolated index (`refs/time-machine/`); `/timeline` restores any turn and supports undo. | [`plugins/time-machine`](plugins/time-machine/README.md) |
| **Narrator** | Full | Speaks a concise turn summary via native OS voices (`say`, `spd-say`/`espeak-ng`, SAPI). Toggled with `/narrator`. | [`plugins/narrator`](plugins/narrator/README.md) |
| **After** | Full | Prompt queue (`/after`, `/before`) with zero-token cards and loop-guarded draining on turn end. | [`plugins/after`](plugins/after/README.md) |
| **Token Meter** | Full | Per-turn and session input, output, and cache tokens in `statusLine`, plus optional `/tokens inline on`. | [`plugins/token-meter`](plugins/token-meter/README.md) |
| **Context Meter** | Full | Right-aligned session `ctx` bar in `statusLine`: cyan, yellow (`/compact`) at 50%, red (`/new`) at 75%. | [`plugins/context-meter`](plugins/context-meter/README.md) |
| **Sub Meter** | Full | Weekly (`7d`) and rolling (`5h`) plan quota bars with reset timers in `statusLine`, configurable via `/quota-bar`. | [`plugins/sub-meter`](plugins/sub-meter/README.md) |
| **Use Flash** | Adapted | Prefix a prompt with `_` (or `/flash`) to delegate the turn to the `flash-worker` (`flash_lite`) subagent. | [`plugins/use-flash`](plugins/use-flash/README.md) |
| **Think Hard** | Adapted | Prefix a prompt with `+` (or `/think-hard`) to enforce structured deep reasoning with the `deep-thinker` (`pro`) agent. | [`plugins/think-hard`](plugins/think-hard/README.md) |
| **Quick Peek** | Adapted | Turns referenced workspace files into clickable `file://` cards after each turn, plus `/peek <file> [lines] [--open]`. | [`plugins/quick-peek`](plugins/quick-peek/README.md) |
| **Image Preview** | Adapted | Auto-cards pasted images with clickable `file://` links + metadata, plus `/preview` (QuickLook) and Kitty/iTerm2 TTY rendering. | [`plugins/image-preview`](plugins/image-preview/README.md) |

## CLI

```bash
better-agy list                                                              # Compare catalog vs installed plugins
better-agy install [plugin...|all] [--statusline] [--replace] [--title] [--auto-update|--no-auto-update]
better-agy uninstall [plugin...|all]                                         # Remove installed plugins
better-agy update [--check] [--force]                                        # Check for and install newer releases
better-agy autoupdate [on|off|status|interval <hours>]                       # Configure automatic background updates
better-agy statusline install [--replace] | uninstall | preview
better-agy title install | uninstall | preview
better-agy preview <image-path> [--open]                                     # Inline Kitty/iTerm2 render in a TTY
better-agy validate                                                          # Strict manifest + catalog verification
better-agy doctor                                                            # Environment, updater, and settings check
```

## Auto-Updates

When installed with `statusLine` or `title`, `better-agy` checks GitHub every **6 hours** in a detached background process (never blocking `agy`) in **notify-only** mode by default (`autoUpdate: false`), displaying a subtle `↑ vX.Y.Z` badge when an update is available. You can apply updates manually at any time or opt in to automatic background installs (`--auto-update` or `autoupdate on`).

```bash
# Check or update manually at any time (even after zero-clone curl | sh install)
node ~/.gemini/antigravity-cli/better-agy/updater.mjs check
node ~/.gemini/antigravity-cli/better-agy/updater.mjs update

# Opt in to automatic background updates or tune check interval (disable checks with BETTER_AGY_NO_UPDATE_CHECK=1)
node ~/.gemini/antigravity-cli/better-agy/updater.mjs autoupdate on
node ~/.gemini/antigravity-cli/better-agy/updater.mjs autoupdate interval 24
node ~/.gemini/antigravity-cli/better-agy/updater.mjs autoupdate off
```

## Development

```bash
npm run validate           # Catalog parity + agy plugin validate --strict
npm run statusline:preview # Preview rendered ANSI statusLine
npm run title:preview      # Preview single-line window title
```

See [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`CHANGELOG.md`](CHANGELOG.md).

## License

MIT © [Zobber](https://github.com/Zobber).  
Inspired by [`midudev/better-claude`](https://github.com/midudev/better-claude) and Time Machine by DiegoMarty.
