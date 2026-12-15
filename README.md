# better-agy

Native plugins, lifecycle hooks, subagents, and a composable terminal `statusLine` for **Google Antigravity (`agy-cli`)**.

**Interactive catalog & installer:** [zobber.github.io/better-agy](https://zobber.github.io/better-agy/)

```text
quota 7d ██████░░ 78% (2d3h) · 5h ███░░░░░ 42% (2h37m) · ↑1.4k ↓380 c6.2k Σ18.4k/4.2k · after ▶ +2 · ⏱ 4 · 🔊 narrator · ctx ██████░░░░ 62% · /compact
```

Requires Node.js 22+ with zero external runtime dependencies. Every plugin passes `agy plugin validate --strict` and installs standalone.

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
| **Image Preview** | Adapted | Reads PNG, JPEG, GIF, WebP, and SVG metadata via `/preview` (`--open` for QuickLook) and renders inline in Kitty/iTerm2. | [`plugins/image-preview`](plugins/image-preview/README.md) |

## CLI

```bash
better-agy list                                                              # Compare catalog vs installed plugins
better-agy install [plugin...|all] [--statusline] [--title] [--no-auto-update]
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

When installed with `statusLine` or `title`, `better-agy` checks GitHub every **6 hours** in a detached background process (never blocking `agy`). When a newer version is published, it atomically updates only your currently installed `better-agy` plugins and runtime `lib/` while preserving all preferences in `plugin_data/` and `settings.json`, then displays a brief `↻ vX.Y.Z (restart agy)` notice until you restart `agy`.

```bash
# Check or update manually at any time (even after zero-clone curl | sh install)
node ~/.gemini/antigravity-cli/better-agy/updater.mjs check
node ~/.gemini/antigravity-cli/better-agy/updater.mjs update

# Tune interval or disable automatic updates (or set BETTER_AGY_AUTO_UPDATE=0)
node ~/.gemini/antigravity-cli/better-agy/updater.mjs autoupdate interval 24
node ~/.gemini/antigravity-cli/better-agy/updater.mjs autoupdate off
```

## License

MIT © Erick Naranjo ([Zobber](https://github.com/Zobber)).  
Inspired by [`midudev/better-claude`](https://github.com/midudev/better-claude) and Time Machine by DiegoMarty.
