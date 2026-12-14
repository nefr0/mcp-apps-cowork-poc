import type { NextFunction, Request, RequestHandler, Response } from "express";
import { createRemoteJWKSet, decodeJwt, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { Env } from "@poc/shared";

export interface AuthInfo {
  sub: string;
  iss: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthInfo;
    }
  }
}

/** Key lookup overrides, so tests need no network. */
export interface KeyResolvers {
  idp?: JWTVerifyGetKey;
  mcp?: JWTVerifyGetKey;
}

export interface TokenVerifier {
  /** Accepts a token from either trusted issuer. Throws on any failure. */
  verify(token: string): Promise<AuthInfo>;
  /** Accepts only a token issued by the IdP. Throws on any failure. */
  verifyIdp(token: string): Promise<AuthInfo>;
}

interface TrustedIssuer {
  iss: string;
  getKey: JWTVerifyGetKey;
  algorithms: string[];
}

export function createTokenVerifier(env: Env, resolvers: KeyResolvers = {}): TokenVerifier {
  const idp: TrustedIssuer = {
    iss: env.publicAuthUrl,
    getKey: resolvers.idp ?? createRemoteJWKSet(new URL(`${env.authOrigin}/jwks`)),
    algorithms: ["RS256", "ES256"],
  };
  const mcp: TrustedIssuer = {
    iss: env.publicMcpUrl,
    getKey: resolvers.mcp ?? createRemoteJWKSet(new URL(`${env.mcpOrigin}/.well-known/jwks.json`)),
    algorithms: ["ES256"],
  };

  async function verifyWith(token: string, issuer: TrustedIssuer): Promise<AuthInfo> {
    const { payload } = await jwtVerify(token, issuer.getKey, {
      issuer: issuer.iss,
      audience: env.publicWebUrl,
      algorithms: issuer.algorithms,
    });
    if (!payload.sub) throw new Error("token has no sub");
    return { sub: payload.sub, iss: issuer.iss };
  }

  return {
    async verify(token) {
      const claimed = decodeJwt(token).iss;
      const issuer = [idp, mcp].find((candidate) => candidate.iss === claimed);
      if (!issuer) throw new Error("untrusted issuer");
      return verifyWith(token, issuer);
    },
    async verifyIdp(token) {
      return verifyWith(token, idp);
    },
  };
}

export function bearerToken(req: Request): string | undefined {
  const match = /^Bearer\s+(\S+)$/i.exec(req.header("authorization") ?? "");
  return match?.[1];
}

function reject(res: Response, description: string, invalid: boolean): void {
  const detail = invalid ? `, error="invalid_token"` : "";
  res.status(401).set("WWW-Authenticate", `Bearer realm="api"${detail}`).json({ error: "unauthorized", description });
}

/** Sets req.auth from a valid bearer token. optional: a missing or bad token is ignored. */
export function requireAuth(verifier: TokenVerifier, options: { optional?: boolean } = {}): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    const token = bearerToken(req);
    if (token === undefined) {
      if (options.optional) return next();
      return reject(res, "missing bearer token", false);
    }
    try {
      req.auth = await verifier.verify(token);
    } catch {
      if (!options.optional) return reject(res, "invalid token", true);
    }
    next();
  };
}
