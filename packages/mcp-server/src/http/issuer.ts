import { randomUUID } from "node:crypto";
import { calculateJwkThumbprint, importJWK, SignJWT, type CryptoKey } from "jose";
import type { Env, Jwk, TokenIssuer, UiToken } from "@poc/shared";

const UI_TOKEN_TTL_SEC = 300;
const API_TOKEN_TTL_SEC = 120;
const PUBLIC_MEMBERS = ["kty", "crv", "x", "y"] as const;

interface Material {
  key: CryptoKey | Uint8Array;
  kid: string;
  publicJwk: Jwk;
}

async function loadMaterial(jwk: Jwk): Promise<Material> {
  const key = await importJWK(jwk as Parameters<typeof importJWK>[0], "ES256");
  const kid = typeof jwk.kid === "string" ? jwk.kid : await calculateJwkThumbprint(jwk as never);
  const members = PUBLIC_MEMBERS.filter((member) => jwk[member] !== undefined).map((member) => [member, jwk[member]]);
  const publicJwk: Jwk = { ...Object.fromEntries(members), kty: jwk.kty, alg: "ES256", use: "sig", kid };
  return { key, kid, publicJwk };
}

/** Signs short-lived handoff tokens for the website/API (ES256, aud = PUBLIC_WEB_URL). */
export function createTokenIssuer(env: Env): TokenIssuer {
  if (!env.mcpMintJwk) throw new Error("MCP_MINT_JWK_PRIVATE is required to mint tokens");
  const material = loadMaterial(env.mcpMintJwk);
  material.catch(() => undefined);

  async function sign(sub: string, ttlSec: number, claims: Record<string, unknown>): Promise<UiToken> {
    const { key, kid } = await material;
    const exp = Math.floor(Date.now() / 1000) + ttlSec;
    const token = await new SignJWT(claims)
      .setProtectedHeader({ alg: "ES256", kid })
      .setIssuer(env.publicMcpUrl)
      .setAudience(env.publicWebUrl)
      .setSubject(sub)
      .setJti(randomUUID())
      .setIssuedAt()
      .setExpirationTime(exp)
      .sign(key);
    return { token, exp };
  }

  return {
    mintUiToken: (sub, viewId) => sign(sub, UI_TOKEN_TTL_SEC, { view_id: viewId }),
    mintApiToken: async (sub) => (await sign(sub, API_TOKEN_TTL_SEC, {})).token,
    jwks: async () => ({ keys: [(await material).publicJwk] }),
  };
}
