#!/usr/bin/env sh
set -eu
ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
if ! command -v node >/dev/null 2>&1; then
  echo "[start] ERROR: Node.js 20+ is required but 'node' was not found in PATH." >&2
  exit 1
fi
exec node "$ROOT_DIR/scripts/start.mjs" "$@"
