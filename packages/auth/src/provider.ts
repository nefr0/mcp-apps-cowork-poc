import express from "express";
import Provider, { errors, type Configuration } from "oidc-provider";
import { OIDC_SCOPES, type Env } from "@poc/shared";
import { findAccount } from "./accounts.js";
import { createInteractionRouter } from "./interactions.js";

export const WEB_CLIENT_ID = "web-spa";
export const SCOPES: string[] = [...OIDC_SCOPES];
const ACCESS_TOKEN_TTL_SECONDS = 3600;

function webRedirectUris(env: Env): string[] {
  const uris = [`${env.publicWebUrl}/auth/callback`];
  if (!env.production) {
    uris.push("http://localhost:8811/auth/callback", "http://127.0.0.1:8811/auth/callback");
  }
  return [...new Set(uris)];
}

function buildConfiguration(env: Env): Configuration {
  const resources = new Set([env.publicWebUrl, env.publicMcpUrl]);
  return {
    clients: [
      {
        client_id: WEB_CLIENT_ID,
        client_name: "Orders Dashboard (web)",
        token_endpoint_auth_method: "none",
        redirect_uris: webRedirectUris(env),
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        scope: SCOPES.join(" "),
      },
    ],
    jwks: env.oidcJwks as Configuration["jwks"],
    cookies: {
      keys: env.oidcCookieKeys ?? [],
      long: { httpOnly: true, sameSite: "none" },
      short: { httpOnly: true, sameSite: "none" },
    },
    scopes: SCOPES,
    claims: { openid: ["sub"], profile: ["name"] },
    pkce: { required: () => true },
    findAccount,
    issueRefreshToken: async (_ctx, client) => client.grantTypeAllowed("refresh_token"),
    expiresWithSession: async () => false,
    clientBasedCORS: (_ctx, origin) => origin === env.webOrigin,
    interactions: { url: (_ctx, interaction) => `/interaction/${interaction.uid}` },
    features: {
      devInteractions: { enabled: false },
      registration: { enabled: true, initialAccessToken: false },
      clientIdMetadataDocument: {
        enabled: true,
        ack: "draft-03",
        allowFetch: async (_ctx, clientId) => URL.parse(clientId)?.protocol === "https:",
      },
      resourceIndicators: {
        enabled: true,
        defaultResource: async (_ctx, client, oneOf) => {
          if (oneOf !== undefined) return oneOf;
          // MCP clients (Claude) may omit `resource`; they still need a JWT with aud = MCP URL.
          return client.clientId === WEB_CLIENT_ID ? env.publicWebUrl : env.publicMcpUrl;
        },
        useGrantedResource: async () => true,
        getResourceServerInfo: async (_ctx, indicator) => {
          if (!resources.has(indicator)) throw new errors.InvalidTarget();
          return {
            scope: SCOPES.join(" "),
            audience: indicator,
            accessTokenFormat: "jwt",
            accessTokenTTL: ACCESS_TOKEN_TTL_SECONDS,
            jwt: { sign: { alg: "RS256" } },
          };
        },
      },
    },
  };
}

export function createProvider(env: Env): Provider {
  const provider = new Provider(env.publicAuthUrl, buildConfiguration(env));
  provider.proxy = true;
  return provider;
}

/** Express host: /healthz, interaction pages, then the oidc-provider callback. */
export function createAuthApp(env: Env): express.Express {
  const provider = createProvider(env);
  const app = express();
  app.set("trust proxy", true);
  app.disable("x-powered-by");
  app.get("/healthz", (_req, res) => {
    res.json({ status: "ok", service: "auth" });
  });
  app.use("/interaction", createInteractionRouter(provider, env));
  app.use(provider.callback());
  return app;
}
