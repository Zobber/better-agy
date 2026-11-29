# Sub Meter

Displays your remaining Antigravity plan quota and reset countdown in the `agy-cli` statusLine (`quota ██████░░ 78% · 2h37m`).

## Install
```bash
agy plugin install ./plugins/sub-meter
better-agy statusline install
```

## Modes
Configure bucket selection via `/quota-bar mode <auto|lowest|all>`:
- `auto` (default): matches active model's quota bucket first, otherwise shows the tightest bucket.
- `lowest`: always shows the bucket with the lowest remaining quota.
- `all`: displays a compact multi-bucket summary sorted from tightest to highest remaining quota (`quota pro 40% · flash 90%`).
