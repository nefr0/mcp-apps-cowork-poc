#!/usr/bin/env bash
# Cloudflare tunnel runner. Usage: tunnel.sh [start|stop|status]
# Token is read from file into TUNNEL_TOKEN env of the child only (never argv).
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOG_DIR="${LOG_DIR:-$REPO/logs}"
TOKEN_FILE="${MCPAPPS_CONFIG_DIR:-$HOME/.config/mcpapps}/tunnel-token"
BIN_DIR="$HOME/.local/bin"
CLOUDFLARED="$BIN_DIR/cloudflared"
PID_FILE="$LOG_DIR/cloudflared.pid"
LOG_FILE="$LOG_DIR/cloudflared.log"

running() { [[ -f "$PID_FILE" ]] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; }

ensure_binary() {
  if [[ -x "$CLOUDFLARED" ]] && "$CLOUDFLARED" --version >/dev/null 2>&1; then return; fi
  mkdir -p "$BIN_DIR"
  local tmp
  tmp="$(mktemp)"
  curl -fsSL --max-time 120 -o "$tmp" \
    "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64"
  chmod 755 "$tmp"
  mv "$tmp" "$CLOUDFLARED"
  "$CLOUDFLARED" --version >/dev/null
}

start() {
  if running; then echo "cloudflared already running pid $(cat "$PID_FILE")"; return; fi
  [[ -s "$TOKEN_FILE" ]] || { echo "missing $TOKEN_FILE: run cloudflare-setup.sh first" >&2; exit 1; }
  ensure_binary
  mkdir -p "$LOG_DIR"
  TUNNEL_TOKEN="$(cat "$TOKEN_FILE")" setsid nohup "$CLOUDFLARED" tunnel --no-autoupdate run \
    >>"$LOG_FILE" 2>&1 </dev/null &
  echo $! >"$PID_FILE"
  local tries
  for tries in $(seq 1 30); do
    grep -q 'Registered tunnel connection' "$LOG_FILE" 2>/dev/null && break
    sleep 1
  done
  if ! grep -q 'Registered tunnel connection' "$LOG_FILE" 2>/dev/null; then
    echo "tunnel did not register; see $LOG_FILE" >&2
    exit 1
  fi
  echo "cloudflared running pid $(cat "$PID_FILE")"
}

stop() {
  if running; then
    kill "$(cat "$PID_FILE")" 2>/dev/null || true
    local tries
    for tries in $(seq 1 10); do
      running || break
      sleep 1
    done
    ! running || kill -9 "$(cat "$PID_FILE")" 2>/dev/null || true
    echo "cloudflared stopped"
  else
    echo "cloudflared not running"
  fi
  rm -f "$PID_FILE"
}

case "${1:-start}" in
  start) start ;;
  stop) stop ;;
  status) if running; then echo "running pid $(cat "$PID_FILE")"; else echo "stopped"; exit 1; fi ;;
  *) echo "usage: $0 [start|stop|status]" >&2; exit 2 ;;
esac
