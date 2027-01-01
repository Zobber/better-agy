# Sub Meter

Displays your remaining Antigravity weekly (`7d`) and rolling (`5h`) plan quota bars with reset countdowns on the left of the `agy-cli` statusLine (`quota 7d ██████░░ 78% (2d3h) · 5h ███░░░░░ 42% (2h37m)`).

## Install
```bash
agy plugin install ./plugins/sub-meter
better-agy statusline install
```

## Modes & Live Sync
Configure bucket selection or force an immediate quota sync via `/quota-bar`:
- `/quota-bar status`: inspect the current bucket selection mode.
- `/quota-bar mode auto` (default): matches the active model family (`gemini` or `3p`) and shows its weekly (`7d`) and 5-hour (`5h`) limits side-by-side.
- `/quota-bar mode lowest`: always shows the single bucket with the lowest remaining quota.
- `/quota-bar mode all`: displays a compact multi-bucket summary sorted from tightest to highest remaining quota (`quota gemini-5h 42% · gemini-weekly 78%`).
- `/quota-bar refresh`: immediately syncs live quota via `agy usage --json` into `quota-cache.json` (the `statusLine` also auto-refreshes in the background every 2 minutes while active, and ticks reset timers live from ISO `reset_time`).
