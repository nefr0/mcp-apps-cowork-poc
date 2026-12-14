#!/usr/bin/env bash
# Idempotent Cloudflare setup: named tunnel, ingress, proxied CNAMEs, token file.
# Run: ZONE_NAME=<your-domain> CF_ACCOUNT_EMAIL=<email> CLOUDFLARE_GLOBAL_KEY=<key> bash deploy/cloudflare-setup.sh
# Optional: HOST_PREFIX (default mcpapps), TUNNEL_NAME, MCPAPPS_CONFIG_DIR.
# Credentials come from env and are fed to curl through a config pipe, never argv.
set -euo pipefail

: "${CLOUDFLARE_GLOBAL_KEY:?CLOUDFLARE_GLOBAL_KEY missing}"
: "${CF_ACCOUNT_EMAIL:?CF_ACCOUNT_EMAIL missing}"

: "${ZONE_NAME:?ZONE_NAME missing (the Cloudflare zone, e.g. <your-domain>)}"
HOST_PREFIX="${HOST_PREFIX:-mcpapps}"
TUNNEL_NAME="${TUNNEL_NAME:-mcpapps-poc}"
TOKEN_DIR="${MCPAPPS_CONFIG_DIR:-$HOME/.config/mcpapps}"
TOKEN_FILE="$TOKEN_DIR/tunnel-token"
API="https://api.cloudflare.com/client/v4"

# host:port pairs
HOSTS=("$HOST_PREFIX-web.$ZONE_NAME:8811" "$HOST_PREFIX-mcp.$ZONE_NAME:8812" "$HOST_PREFIX-auth.$ZONE_NAME:8813")

# cf METHOD PATH [JSON_BODY]; prints response JSON, fails on success=false.
cf() {
  local method="$1" path="$2" body="${3:-}" out
  local -a args=(-sS --max-time 30 -X "$method" -K - -H "Content-Type: application/json")
  [[ -n "$body" ]] && args+=(--data "$body")
  out="$(printf 'header = "X-Auth-Email: %s"\nheader = "X-Auth-Key: %s"\n' "$CF_ACCOUNT_EMAIL" "$CLOUDFLARE_GLOBAL_KEY" | curl "${args[@]}" "$API$path")"
  if [[ "$(jq -r '.success' <<<"$out")" != "true" ]]; then
    echo "cloudflare API failed: $method $path: $(jq -c '[.errors[]? | {code, message}]' <<<"$out")" >&2
    return 1
  fi
  printf '%s' "$out"
}

zone_json="$(cf GET "/zones?name=$ZONE_NAME")"
ZONE_ID="$(jq -er '.result[0].id' <<<"$zone_json")"
ACCOUNT_ID="$(jq -er '.result[0].account.id' <<<"$zone_json")"

tunnel_json="$(cf GET "/accounts/$ACCOUNT_ID/cfd_tunnel?name=$TUNNEL_NAME&is_deleted=false")"
TUNNEL_ID="$(jq -r '.result[0].id // empty' <<<"$tunnel_json")"
if [[ -z "$TUNNEL_ID" ]]; then
  created="$(cf POST "/accounts/$ACCOUNT_ID/cfd_tunnel" "$(jq -nc --arg n "$TUNNEL_NAME" '{name:$n, config_src:"cloudflare"}')")"
  TUNNEL_ID="$(jq -er '.result.id' <<<"$created")"
  echo "tunnel created: ${TUNNEL_ID:0:8}"
else
  echo "tunnel exists: ${TUNNEL_ID:0:8}"
fi

ingress='[]'
for entry in "${HOSTS[@]}"; do
  ingress="$(jq -c --arg h "${entry%%:*}" --arg s "http://127.0.0.1:${entry##*:}" '. + [{hostname:$h, service:$s}]' <<<"$ingress")"
done
ingress="$(jq -c '. + [{service:"http_status:404"}]' <<<"$ingress")"
cf PUT "/accounts/$ACCOUNT_ID/cfd_tunnel/$TUNNEL_ID/configurations" "$(jq -nc --argjson i "$ingress" '{config:{ingress:$i}}')" >/dev/null

target="$TUNNEL_ID.cfargotunnel.com"
for entry in "${HOSTS[@]}"; do
  host="${entry%%:*}"
  existing="$(cf GET "/zones/$ZONE_ID/dns_records?name=$host")"
  record_id="$(jq -r '.result[0].id // empty' <<<"$existing")"
  record_type="$(jq -r '.result[0].type // empty' <<<"$existing")"
  body="$(jq -nc --arg n "$host" --arg c "$target" '{type:"CNAME", name:$n, content:$c, proxied:true, ttl:1}')"
  if [[ -z "$record_id" ]]; then
    cf POST "/zones/$ZONE_ID/dns_records" "$body" >/dev/null
    echo "dns created: $host"
  elif [[ "$record_type" != "CNAME" ]]; then
    echo "refusing: $host exists as $record_type, not CNAME" >&2
    exit 1
  else
    cf PUT "/zones/$ZONE_ID/dns_records/$record_id" "$body" >/dev/null
    echo "dns upserted: $host"
  fi
done

umask 077
mkdir -p "$TOKEN_DIR"
chmod 700 "$TOKEN_DIR"
token_json="$(cf GET "/accounts/$ACCOUNT_ID/cfd_tunnel/$TUNNEL_ID/token")"
jq -er '.result' <<<"$token_json" >"$TOKEN_FILE"
chmod 600 "$TOKEN_FILE"
echo "token written: $TOKEN_FILE"
echo "tunnel ${TUNNEL_ID:0:8}: ${HOSTS[*]%%:*}"
