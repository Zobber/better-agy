# Token Meter

Shows each turn's input (`↑`), output (`↓`), and cache (`c`) tokens plus session totals in the `agy-cli` statusLine (colored via `better-agy statusline install`) or inline after every turn.

## Install
```bash
agy plugin install ./plugins/token-meter
better-agy statusline install
```

## Usage
- Automatically activates the `↑1.2k ↓340 c4.1k` segment in `better-agy`'s `statusLine`.
- Run `/tokens status` to inspect current mode, or `/tokens inline on` / `/tokens inline off` to toggle the zero-token inline markdown card after each turn.
