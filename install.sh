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

if ! node -e '
  const raw = process.argv[1] || "";
  if (!raw.startsWith("https://")) process.exit(1);
  let u;
  try { u = new URL(raw); } catch { process.exit(1); }
  if (u.protocol !== "https:" || !u.hostname || u.username || u.password || u.search || u.hash) process.exit(1);
  const host = u.hostname.replace(/\.+$/, "");
  const priv = /^(localhost|.*\.localhost|0\.\d+\.\d+\.\d+|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|\[?::\]?|\[?::1\]?|\[?::ffff:.*|\[?64:ff9b:.*|\[?f[cd][0-9a-f]{2}:.*|\[?fe[89ab][0-9a-f]:.*|\[?fec0:.*)$/i;
  if (!host || priv.test(host)) process.exit(1);
' "$REPO_URL"; then
  printf 'Error: unsafe BETTER_AGY_REPO_URL: %s\n' "$REPO_URL" >&2
  exit 1
fi

case "$REF" in
  -*|*..*|*[!A-Za-z0-9._/-]*|"")
    printf 'Error: invalid BETTER_AGY_REF: %s\n' "$REF" >&2
    exit 1
    ;;
esac

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/better-agy-install.XXXXXX")"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT
trap 'cleanup; exit 130' INT
trap 'cleanup; exit 143' TERM

printf 'Fetching better-agy (%s)...\n' "$REF"
GIT_SAFE_OPTS="-c core.hooksPath=/dev/null -c core.symlinks=false -c core.fsmonitor=false -c submodule.recurse=false -c protocol.allow=never -c protocol.https.allow=always -c http.followRedirects=false"
if printf '%s' "$REF" | grep -Eq '^[0-9a-fA-F]{40}$'; then
  mkdir -p "$TMP_DIR/better-agy"
  # shellcheck disable=SC2086
  if ! (
    cd "$TMP_DIR/better-agy" &&
    git init -q &&
    git $GIT_SAFE_OPTS fetch --depth 1 -- "$REPO_URL" "$REF" >/dev/null 2>&1 &&
    git $GIT_SAFE_OPTS checkout -q FETCH_HEAD
  ); then
    printf 'Error: failed to fetch %s (commit: %s)\n' "$REPO_URL" "$REF" >&2
    exit 1
  fi
else
  # shellcheck disable=SC2086
  if ! git clone $GIT_SAFE_OPTS --depth 1 --branch "$REF" -- "$REPO_URL" "$TMP_DIR/better-agy" >/dev/null; then
    printf 'Error: failed to clone %s (ref: %s)\n' "$REPO_URL" "$REF" >&2
    exit 1
  fi
fi

if [ "$#" -eq 0 ]; then
  set -- all --statusline
fi

node "$TMP_DIR/better-agy/bin/better-agy.mjs" install "$@"
printf '\nDone! Restart agy (or open a new session) to load your newly installed plugins.\n'
