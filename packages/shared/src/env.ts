import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";

export type Service = "web" | "mcp" | "auth";
export type Jwk = { kty: string; [key: string]: unknown };

export interface Env {
  service: Service;
  nodeEnv: string;
  production: boolean;
  /** Listen address. HOST, default 127.0.0.1. */
  host: string;
  port: number;
  publicWebUrl: string;
  publicMcpUrl: string;
  publicAuthUrl: string;
  webOrigin: string;
  mcpOrigin: string;
  authOrigin: string;
  /** auth only. Private JWKS for oidc-provider. */
  oidcJwks?: { keys: Jwk[] };
  /** auth only. Cookie signing keys. */
  oidcCookieKeys?: string[];
  /** auth only. */
  demoUserPassword?: string;
  /** mcp only. Private JWK (ES256) for handoff tokens. */
  mcpMintJwk?: Jwk;
  frameAncestors: string;
  /** `_meta.ui.domain` for the shell resource. */
  uiDomain: string;
  openWaitMs: number;
  allowInframeLogin: boolean;
  logDir: string;
}

export type EnvSource = Record<string, string | undefined>;

export const DEFAULT_PORTS: Record<Service, number> = { web: 8811, mcp: 8812, auth: 8813 };
export const UI_DOMAIN_SUFFIX = ".claudemcpcontent.com";
const DEV_DEMO_PASSWORD = "demo";
/** Claude renders the view only after open_sales_console returns, so a long wait is pure delay (docs/experiments.md E1). */
export const DEFAULT_OPEN_WAIT_MS = 1500;

/** First 32 hex of sha256(full connector URL) + `.claudemcpcontent.com`. */
export function computeUiDomain(mcpUrl: string): string {
  return createHash("sha256").update(mcpUrl).digest("hex").slice(0, 32) + UI_DOMAIN_SUFFIX;
}

function present(value: string | undefined): string | undefined {
  return value === undefined || value.trim() === "" ? undefined : value.trim();
}

function thumbprint(jwk: Jwk): string {
  const members: Record<string, unknown> = {};
  const names = jwk.kty === "RSA" ? ["e", "kty", "n"] : ["crv", "kty", "x", "y"];
  for (const name of names) members[name] = jwk[name];
  return createHash("sha256").update(JSON.stringify(members)).digest("base64url");
}

function ephemeralJwk(alg: "RS256" | "ES256"): Jwk {
  const pair =
    alg === "RS256"
      ? generateKeyPairSync("rsa", { modulusLength: 2048 })
      : generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = pair.privateKey.export({ format: "jwk" }) as Jwk;
  return { ...jwk, alg, use: "sig", kid: thumbprint(jwk) };
}

function parseJson<T>(name: string, raw: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error(`${name} is not valid JSON`);
  }
}

function parseUrl(name: string, raw: string, trimSlash: boolean): string {
  try {
    new URL(raw);
  } catch {
    throw new Error(`${name} is not a valid URL`);
  }
  return trimSlash ? raw.replace(/\/+$/, "") : raw;
}

function parseInteger(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) throw new Error(`${name} must be a non-negative integer`);
  return value;
}

class Reader {
  readonly missing: string[] = [];
  constructor(
    private readonly source: EnvSource,
    private readonly production: boolean,
  ) {}

  /** Returns the value, or the dev fallback, or records a production miss. */
  get(name: string, devFallback: () => string): string {
    const value = present(this.source[name]);
    if (value !== undefined) return value;
    if (this.production) this.missing.push(name);
    return devFallback();
  }

  optional(name: string): string | undefined {
    return present(this.source[name]);
  }
}

function buildSecrets(service: Service, reader: Reader): Partial<Env> {
  if (service === "auth") {
    const jwksRaw = reader.get("OIDC_JWKS_PRIVATE", () => JSON.stringify({ keys: [ephemeralJwk("RS256")] }));
    const cookies = reader.get("OIDC_COOKIE_KEYS", () => randomBytes(32).toString("base64url"));
    return {
      oidcJwks: parseJson<{ keys: Jwk[] }>("OIDC_JWKS_PRIVATE", jwksRaw),
      oidcCookieKeys: cookies.split(",").map((key) => key.trim()).filter(Boolean),
      demoUserPassword: reader.get("DEMO_USER_PASSWORD", () => DEV_DEMO_PASSWORD),
    };
  }
  if (service === "mcp") {
    const jwkRaw = reader.get("MCP_MINT_JWK_PRIVATE", () => JSON.stringify(ephemeralJwk("ES256")));
    return { mcpMintJwk: parseJson<Jwk>("MCP_MINT_JWK_PRIVATE", jwkRaw) };
  }
  return {};
}

/**
 * Typed env for one service. Outside production, missing keys are generated
 * ephemerally and URLs default to localhost. In production a missing required
 * variable throws (names only, never values).
 */
export function loadEnv(service: Service, source: EnvSource = process.env): Env {
  const nodeEnv = source.NODE_ENV ?? "development";
  const production = nodeEnv === "production";
  const reader = new Reader(source, production);
  const webUrl = reader.get("PUBLIC_WEB_URL", () => `http://localhost:${DEFAULT_PORTS.web}`);
  const mcpUrl = reader.get("PUBLIC_MCP_URL", () => `http://localhost:${DEFAULT_PORTS.mcp}/mcp`);
  const authUrl = reader.get("PUBLIC_AUTH_URL", () => `http://localhost:${DEFAULT_PORTS.auth}`);
  const secrets = buildSecrets(service, reader);
  if (reader.missing.length > 0) {
    throw new Error(`Missing required env in production: ${reader.missing.join(", ")}`);
  }
  const publicWebUrl = parseUrl("PUBLIC_WEB_URL", webUrl, true);
  const publicMcpUrl = parseUrl("PUBLIC_MCP_URL", mcpUrl, false);
  const publicAuthUrl = parseUrl("PUBLIC_AUTH_URL", authUrl, true);
  const uiDomain = reader.optional("UI_DOMAIN") ?? computeUiDomain(publicMcpUrl);
  return {
    service,
    nodeEnv,
    production,
    host: reader.optional("HOST") ?? "127.0.0.1",
    port: parseInteger("PORT", reader.optional("PORT"), DEFAULT_PORTS[service]),
    publicWebUrl,
    publicMcpUrl,
    publicAuthUrl,
    webOrigin: new URL(publicWebUrl).origin,
    mcpOrigin: new URL(publicMcpUrl).origin,
    authOrigin: new URL(publicAuthUrl).origin,
    ...secrets,
    frameAncestors: reader.optional("FRAME_ANCESTORS") ?? `https://claude.ai https://${uiDomain}`,
    uiDomain,
    openWaitMs: parseInteger("OPEN_WAIT_MS", reader.optional("OPEN_WAIT_MS"), DEFAULT_OPEN_WAIT_MS),
    allowInframeLogin: reader.optional("ALLOW_INFRAME_LOGIN") === "true",
    logDir: reader.optional("LOG_DIR") ?? "./logs",
  };
}
