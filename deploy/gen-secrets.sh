#!/usr/bin/env bash
# Writes <repo>/.env.local (mode 0600) with production env for run-local.sh.
# Usage: gen-secrets.sh [--force]. Never prints values.
# `secret` CLI has no set verb, so DEMO_USER_PASSWORD lives in .env.local only.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="$REPO/.env.local"
FORCE=0
[[ "${1:-}" == "--force" ]] && FORCE=1

if [[ -e "$TARGET" && "$FORCE" -ne 1 ]]; then
  echo "refusing to overwrite $TARGET (use --force)" >&2
  exit 1
fi

TARGET="$TARGET" LOG_DIR="${LOG_DIR:-$REPO/logs}" node --input-type=module - <<'JS'
import { createHash, generateKeyPairSync, randomBytes, randomInt } from "node:crypto";
import { chmodSync, writeFileSync } from "node:fs";

function thumbprint(jwk) {
  const names = jwk.kty === "RSA" ? ["e", "kty", "n"] : ["crv", "kty", "x", "y"];
  const members = {};
  for (const name of names) members[name] = jwk[name];
  return createHash("sha256").update(JSON.stringify(members)).digest("base64url");
}

function signingJwk(alg) {
  const pair = alg === "RS256"
    ? generateKeyPairSync("rsa", { modulusLength: 2048 })
    : generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = pair.privateKey.export({ format: "jwk" });
  return { ...jwk, alg, use: "sig", kid: thumbprint(jwk) };
}

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
const password = Array.from({ length: 16 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
const cookieKeys = [randomBytes(32).toString("base64url"), randomBytes(32).toString("base64url")].join(",");
const jwks = JSON.stringify({ keys: [signingJwk("RS256")] });
const mintJwk = JSON.stringify(signingJwk("ES256"));

const lines = [
  "NODE_ENV=production",
  "PUBLIC_WEB_URL=https://mcpapps-web.nefro.dev",
  "PUBLIC_MCP_URL=https://mcpapps-mcp.nefro.dev/mcp",
  "PUBLIC_AUTH_URL=https://mcpapps-auth.nefro.dev",
  `LOG_DIR=${process.env.LOG_DIR}`,
  `DEMO_USER_PASSWORD=${password}`,
  `OIDC_COOKIE_KEYS=${cookieKeys}`,
  `OIDC_JWKS_PRIVATE='${jwks}'`,
  `MCP_MINT_JWK_PRIVATE='${mintJwk}'`,
];
writeFileSync(process.env.TARGET, lines.join("\n") + "\n", { mode: 0o600 });
chmodSync(process.env.TARGET, 0o600);
JS
echo "wrote $TARGET (0600)"
