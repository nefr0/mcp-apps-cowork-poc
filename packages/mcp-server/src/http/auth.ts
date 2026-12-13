import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import { AuthError, type Env, type McpAuth } from "@poc/shared";

/** `verify` result: `sub` is the contract, the rest feeds `req.auth`. */
export interface VerifiedClaims {
  sub: string;
  clientId?: string;
  scopes?: string[];
  /** Seconds since epoch. */
  exp?: number;
}

export interface McpAuthDeps {
  /** Key resolver override (tests). Default: remote JWKS of the IdP found via discovery. */
  keys?: JWTVerifyGetKey;
}

const ALGORITHMS = ["RS256", "PS256", "ES256", "EdDSA"];
const DISCOVERY_TIMEOUT_MS = 5000;

async function discoverJwksUri(authUrl: string): Promise<URL> {
  const fallback = new URL(`${authUrl}/jwks`);
  try {
    const res = await fetch(`${authUrl}/.well-known/openid-configuration`, {
      signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
    });
    if (!res.ok) return fallback;
    const meta = (await res.json()) as { jwks_uri?: unknown };
    return typeof meta.jwks_uri === "string" ? new URL(meta.jwks_uri) : fallback;
  } catch {
    return fallback;
  }
}

function lazyRemoteKeys(authUrl: string): JWTVerifyGetKey {
  let remote: Promise<JWTVerifyGetKey> | undefined;
  return async (header, token) => {
    remote ??= discoverJwksUri(authUrl).then((uri) => createRemoteJWKSet(uri));
    return (await remote)(header, token);
  };
}

function bearerToken(authorization: string | undefined): string {
  const match = /^Bearer +(\S+)$/i.exec(authorization ?? "");
  if (!match?.[1]) throw new AuthError("missing bearer token");
  return match[1];
}

function toAuthError(err: unknown): AuthError {
  if (err instanceof AuthError) return err;
  if (err instanceof errors.JWKSTimeout) return new AuthError("identity provider unreachable", 503);
  if (err instanceof errors.JOSEError) return new AuthError(`invalid token: ${err.code}`);
  return new AuthError("invalid token");
}

function scopesOf(scope: unknown): string[] {
  return typeof scope === "string" ? scope.split(" ").filter(Boolean) : [];
}

/** Verifies IdP-issued access tokens: iss = PUBLIC_AUTH_URL, aud = PUBLIC_MCP_URL, exp. */
export function createMcpAuth(env: Env, deps: McpAuthDeps = {}): McpAuth {
  const keys = deps.keys ?? lazyRemoteKeys(env.publicAuthUrl);
  return {
    async verify(authorization?: string): Promise<VerifiedClaims> {
      try {
        const token = bearerToken(authorization);
        const { payload } = await jwtVerify(token, keys, {
          issuer: env.publicAuthUrl,
          audience: env.publicMcpUrl,
          algorithms: ALGORITHMS,
          requiredClaims: ["exp", "sub"],
          clockTolerance: 5,
        });
        const clientId = payload.client_id ?? payload.azp;
        return {
          sub: String(payload.sub),
          clientId: typeof clientId === "string" ? clientId : undefined,
          scopes: scopesOf(payload.scope),
          exp: payload.exp,
        };
      } catch (err) {
        throw toAuthError(err);
      }
    },
  };
}
