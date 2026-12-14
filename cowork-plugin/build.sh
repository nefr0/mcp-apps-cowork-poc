#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [ -f "$root/.env.local" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$root/.env.local"
  set +a
fi

if [ -z "${PUBLIC_MCP_URL:-}" ]; then
  echo "error: PUBLIC_MCP_URL is unset. Set it in the environment or .env.local, e.g. PUBLIC_MCP_URL=https://<host>/mcp" >&2
  exit 1
fi

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT

cp -R "$root/cowork-plugin/plugin/." "$stage/"
printf '{"mcpServers":{"sales-console":{"type":"http","url":"%s"}}}\n' "$PUBLIC_MCP_URL" > "$stage/.mcp.json"

mkdir -p "$root/cowork-plugin/dist"
zip_path="$root/cowork-plugin/dist/sales-console-poc.zip"
rm -f "$zip_path"
(cd "$stage" && zip -qr "$zip_path" .)

echo "$zip_path"
