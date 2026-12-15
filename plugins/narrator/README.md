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
- `/narrator voice <name>` — pin a specific macOS `say` voice (e.g., `Paulina`, `Samantha`)
- `/narrator rate <wpm>` — adjust macOS `say` speaking rate (80–400 wpm)
- `/narrator test` — speak a short sample sentence
