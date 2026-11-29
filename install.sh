#!/usr/bin/env sh
# One-command zero-clone installer for better-agy.
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/Zobber/better-agy/main/install.sh | sh
#   curl -fsSL https://raw.githubusercontent.com/Zobber/better-agy/main/install.sh | sh -s -- commit time-machine context-meter --statusline
set -eu

REPO_URL="${BETTER_AGY_REPO_URL:-https://github.com/Zobber/better-agy.git}"
REF="${BETTER_AGY_REF:-main}"

need_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    printf 'Error: required command not found: %s\n' "$1" >&2
    exit 1
  fi
}

need_cmd git
need_cmd node
need_cmd agy

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  printf 'Error: Node.js >= 22 is required (found v%s).\n' "$(node -p 'process.versions.node')" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/better-agy-install.XXXXXX")"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT INT TERM

printf 'Fetching better-agy (%s)...\n' "$REF"
git clone --depth 1 --branch "$REF" "$REPO_URL" "$TMP_DIR/better-agy" >/dev/null 2>&1

if [ "$#" -eq 0 ]; then
  set -- all --statusline
fi

node "$TMP_DIR/better-agy/bin/better-agy.mjs" install "$@"
printf '\nDone! Restart agy (or open a new session) to load your newly installed plugins.\n'
