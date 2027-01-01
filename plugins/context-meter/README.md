# Context Meter

Displays the active session's context window fill as a clearly labeled (`ctx`) color-coded bar on the right side of `agy-cli`'s statusLine:
- Cyan below `warnAt` (default `50%`)
- Yellow (`· /compact`) between `warnAt` and `dangerAt` (default `75%`)
- Red (`· /new`) at or above `dangerAt`

## Install
```bash
agy plugin install ./plugins/context-meter
better-agy statusline install
```

## Configuration
Run `/context-bar status` to inspect current thresholds, or `/context-bar set --warn 50 --danger 75 --alerts on|off [--window 200000]`.
`--window` configures the token denominator used by optional `PostInvocation` `--alerts` (the `statusLine` bar reads `context_window.used_percentage` directly from `agy-cli`).
