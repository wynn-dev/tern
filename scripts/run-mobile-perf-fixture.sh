#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ORIG_HOME="${HOME:-}"
BUN_BIN="$(command -v bun || true)"
if [[ -z "$BUN_BIN" && -n "$ORIG_HOME" && -x "$ORIG_HOME/.bun/bin/bun" ]]; then
  BUN_BIN="$ORIG_HOME/.bun/bin/bun"
fi
if [[ -z "$BUN_BIN" ]]; then
  echo "Refusing to run: bun not found in PATH." >&2
  exit 1
fi

BASE="$(mktemp -d "${TMPDIR:-/tmp}/tern-perf.XXXXXX")"
chmod 700 "$BASE"
mkdir -p "$BASE/home" "$BASE/tern/money" "$BASE/xdg-config" "$BASE/xdg-data"
chmod 700 "$BASE/home" "$BASE/tern" "$BASE/tern/money" "$BASE/xdg-config" "$BASE/xdg-data"
(umask 077 && printf 'tern-perf-fixture-v1\n' > "$BASE/.tern-perf-fixture")

export HOME="$BASE/home"
export TERN_HOME="$BASE/tern"
export FLORIN_HOME="$BASE/tern/money"
export FLORIN_PORT="${FLORIN_PORT:-17422}"
export TERN_MONEY_NO_JOBS=1
export XDG_CONFIG_HOME="$BASE/xdg-config"
export XDG_DATA_HOME="$BASE/xdg-data"
export TERN_PERF_ISOLATED="1"
export TERN_PERF_DIR="$BASE"

cd "$ROOT"
exec "$BUN_BIN" scripts/mobile-perf-fixture.ts "$@"
