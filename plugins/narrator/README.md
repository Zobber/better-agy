# Narrator

Reads aloud a short, clean summary of each completed `agy` turn using free native OS speech synthesis (`say` on macOS, `spd-say`/`espeak-ng` on Linux, PowerShell `System.Speech` on Windows).

Starts **disabled** by default so installing never talks unexpectedly.

## Install
```bash
agy plugin install ./plugins/narrator
```

## Usage
- `/narrator` — toggle on/off
- `/narrator on` / `/narrator off` / `/narrator status`
- `/narrator voice [name]` — pin a specific macOS `say` voice (e.g., `Paulina`, `Samantha`), or omit `<name>` to reset to the system default
- `/narrator rate <wpm>` — adjust macOS `say` speaking rate (80–400 wpm)
- `/narrator max-chars <100-2000>` — adjust spoken response length limit (default `350`)
- `/narrator test` — speak a short sample sentence

> **Platform note:** Runs on `Stop` after each turn completes (no mid-turn streaming TTS) and cleans/truncates the latest `PLANNER_RESPONSE` locally without an extra LLM summarization call.
