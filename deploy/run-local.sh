#!/usr/bin/env bash
# Build, then start auth (8813), api/web (8811), mcp-server (8812) detached.
# Pids and logs live in LOG_DIR. Restart = stop-local.sh then run-local.sh.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO"
[[ -f .env.local ]] || { echo "missing .env.local: run deploy/gen-secrets.sh" >&2; exit 1; }
# Logs stay in this checkout (stop-local.sh reads pids from the same place);
# a LOG_DIR inside the env file (e.g. copied from another worktree) is ignored.
CALLER_LOG_DIR="${LOG_DIR:-}"
set -a
# shellcheck disable=SC1091
source .env.local
set +a
LOG_DIR="${CALLER_LOG_DIR:-$REPO/logs}"
export LOG_DIR
mkdir -p "$LOG_DIR"

# name workspace port
SERVICES=("auth @poc/auth 8813" "api @poc/api 8811" "mcp @poc/mcp-server 8812")

alive() { [[ -f "$1" ]] && kill -0 "$(cat "$1")" 2>/dev/null; }

for entry in "${SERVICES[@]}"; do
  read -r name _ _ <<<"$entry"
  if alive "$LOG_DIR/$name.pid"; then
    echo "$name already running; run deploy/stop-local.sh first" >&2
    exit 1
  fi
done

npm run build -w @poc/web -w @poc/mcp-shell >"$LOG_DIR/build.log" 2>&1 || {
  echo "build failed; see $LOG_DIR/build.log" >&2
  exit 1
}

for entry in "${SERVICES[@]}"; do
  read -r name workspace port <<<"$entry"
  PORT="$port" setsid nohup npm run start -w "$workspace" >>"$LOG_DIR/$name.log" 2>&1 </dev/null &
  echo $! >"$LOG_DIR/$name.pid"
done

wait_port() {
  local port="$1" deadline=$((SECONDS + $2))
  until (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; do
    ((SECONDS < deadline)) || return 1
    sleep 1
  done
}

for entry in "${SERVICES[@]}"; do
  read -r name _ port <<<"$entry"
  if ! wait_port "$port" 60; then
    echo "$name not listening on $port; see $LOG_DIR/$name.log" >&2
    bash "$REPO/deploy/stop-local.sh" >/dev/null
    exit 1
  fi
  echo "$name up on 127.0.0.1:$port pid $(cat "$LOG_DIR/$name.pid")"
done
