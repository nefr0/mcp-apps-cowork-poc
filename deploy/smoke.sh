#!/usr/bin/env bash
# Smoke checks. Usage: smoke.sh [local|public]  (default local)
#   local : hits 127.0.0.1:8811-8813 directly
#   public: hits the PUBLIC_* origins through the tunnel
# Expected values come from .env.local (PUBLIC_MCP_URL, PUBLIC_AUTH_URL).
set -uo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE="${1:-local}"
if [[ -f "$REPO/.env.local" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$REPO/.env.local"
  set +a
fi
: "${PUBLIC_MCP_URL:?PUBLIC_MCP_URL unset}"
: "${PUBLIC_AUTH_URL:?PUBLIC_AUTH_URL unset}"
: "${PUBLIC_WEB_URL:?PUBLIC_WEB_URL unset}"

case "$MODE" in
  local) WEB="http://127.0.0.1:8811"; MCP="http://127.0.0.1:8812"; AUTH="http://127.0.0.1:8813" ;;
  public) WEB="${PUBLIC_WEB_URL%/}"; MCP="$(node -p 'new URL(process.argv[1]).origin' "$PUBLIC_MCP_URL")"; AUTH="${PUBLIC_AUTH_URL%/}" ;;
  *) echo "usage: $0 [local|public]" >&2; exit 2 ;;
esac

FAILS=0
check() { # name expected actual
  if [[ "$2" == "$3" ]]; then echo "PASS $1"; else echo "FAIL $1 (expected '$2', got '$3')"; FAILS=$((FAILS + 1)); fi
}

for pair in "web:$WEB" "mcp:$MCP" "auth:$AUTH"; do
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "${pair#*:}/healthz")"
  check "healthz ${pair%%:*}" 200 "$code"
done

headers="$(curl -s -D - -o /dev/null --max-time 15 -X POST "$MCP/mcp" \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  --data '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke","version":"0"}}}')"
check "mcp no token status" 401 "$(awk 'NR==1{print $2}' <<<"$headers")"
metadata_url="$(grep -i '^www-authenticate:' <<<"$headers" | sed -n 's/.*resource_metadata="\([^"]*\)".*/\1/p' | head -1)"
if [[ -n "$metadata_url" ]]; then echo "PASS www-authenticate has resource_metadata"; else echo "FAIL www-authenticate has resource_metadata"; FAILS=$((FAILS + 1)); fi

if [[ -n "$metadata_url" ]]; then
  metadata_path="$(node -p 'const u = new URL(process.argv[1]); u.pathname + u.search' "$metadata_url")"
  resource="$(curl -s --max-time 15 "$MCP$metadata_path" | jq -r '.resource // empty')"
  check "PRM resource == PUBLIC_MCP_URL" "$PUBLIC_MCP_URL" "$resource"
fi

issuer="$(curl -s --max-time 15 "$AUTH/.well-known/openid-configuration" | jq -r '.issuer // empty')"
check "auth issuer == PUBLIC_AUTH_URL" "${PUBLIC_AUTH_URL%/}" "${issuer%/}"

if [[ "$FAILS" -gt 0 ]]; then echo "FAIL: $FAILS check(s)"; exit 1; fi
echo "PASS: all checks ($MODE)"
