import { createHash, randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { createServer } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLocalJWKSet, jwtVerify } from "jose";
import { loadEnv, type Env } from "@poc/shared";
import { createAuthApp } from "./provider.js";

const WEB_URL = "https://web.test";
const MCP_URL = "https://mcp.test/mcp";
const WEB_CALLBACK = `${WEB_URL}/auth/callback`;
const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

class Browser {
  private readonly jar = new Map<string, string>();

  async request(url: string, init: RequestInit = {}): Promise<Response> {
    const cookie = [...this.jar].map(([name, value]) => `${name}=${value}`).join("; ");
    const response = await fetch(url, { ...init, redirect: "manual", headers: { ...init.headers, cookie } });
    for (const line of response.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at);
      const value = pair.slice(at + 1);
      if (value === "" || /expires=Thu, 01 Jan 1970/i.test(line)) this.jar.delete(name);
      else this.jar.set(name, value);
    }
    return response;
  }

  /** Follows 303/302 redirects on the issuer until the target leaves it. */
  async follow(response: Response, issuer: string): Promise<Response> {
    let current = response;
    while (current.status >= 300 && current.status < 400) {
      const location = new URL(current.headers.get("location") ?? "", issuer);
      if (location.origin !== issuer) return current;
      current = await this.request(location.href);
    }
    return current;
  }

  async post(url: string, fields: Record<string, string>): Promise<Response> {
    return this.request(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields),
    });
  }
}

describe("auth server", () => {
  let server: Server;
  let env: Env;
  let issuer: string;

  beforeAll(async () => {
    const port = await freePort();
    issuer = `http://127.0.0.1:${port}`;
    env = loadEnv("auth", {
      NODE_ENV: "test",
      PUBLIC_WEB_URL: WEB_URL,
      PUBLIC_MCP_URL: MCP_URL,
      PUBLIC_AUTH_URL: issuer,
      DEMO_USER_PASSWORD: "s3cret",
    });
    server = createAuthApp(env).listen(port, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  async function authorize(browser: Browser, clientId: string, redirectUri: string, extra: Record<string, string>) {
    const verifier = randomBytes(32).toString("base64url");
    const params = new URLSearchParams({
      client_id: clientId,
      response_type: "code",
      redirect_uri: redirectUri,
      scope: "openid profile offline_access",
      state: "xyz",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      prompt: "consent",
      ...extra,
    });
    const start = await browser.request(`${issuer}/auth?${params}`);
    expect(start.status).toBe(303);
    const login = await browser.follow(start, issuer);
    expect(login.status).toBe(200);
    return { verifier, login, html: await login.text() };
  }

  async function signIn(browser: Browser, html: string, username: string, password: string): Promise<Response> {
    const action = /action="([^"]+)"/.exec(html)?.[1] ?? "";
    const submitted = await browser.post(`${issuer}${action}`, { username, password });
    return browser.follow(submitted, issuer);
  }

  async function fullFlow(clientId: string, redirectUri: string, extra: Record<string, string>) {
    const browser = new Browser();
    const { verifier, html } = await authorize(browser, clientId, redirectUri, extra);
    expect(html).toContain("Sign in");
    const consent = await signIn(browser, html, "alice", "s3cret");
    expect(consent.status).toBe(200);
    const consentHtml = await consent.text();
    expect(consentHtml).toContain("Authorize");
    const confirmPath = /action="([^"]+\/confirm)"/.exec(consentHtml)?.[1] ?? "";
    const confirmed = await browser.post(`${issuer}${confirmPath}`, {});
    const done = await browser.follow(confirmed, issuer);
    expect(done.status).toBe(303);
    const callback = new URL(done.headers.get("location") ?? "");
    expect(callback.origin + callback.pathname).toBe(redirectUri);
    expect(callback.searchParams.get("state")).toBe("xyz");
    const code = callback.searchParams.get("code") ?? "";
    const token = await fetch(`${issuer}/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: WEB_URL },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }),
    });
    expect(token.status).toBe(200);
    return { body: (await token.json()) as Record<string, string>, headers: token.headers };
  }

  async function verifyAccessToken(accessToken: string) {
    const jwks = await (await fetch(`${issuer}/jwks`)).json();
    return jwtVerify(accessToken, createLocalJWKSet(jwks as Parameters<typeof createLocalJWKSet>[0]), {
      issuer,
    });
  }

  it("serves healthz", async () => {
    expect((await fetch(`${issuer}/healthz`)).status).toBe(200);
  });

  it("allows https and localhost form redirects on interaction pages outside production", async () => {
    const { login } = await authorize(new Browser(), "web-spa", WEB_CALLBACK, {});
    const csp = login.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("form-action 'self' https: http://localhost:* http://127.0.0.1:*");
  });

  it("advertises CIMD, S256, public clients and DCR", async () => {
    const meta = (await (await fetch(`${issuer}/.well-known/openid-configuration`)).json()) as Record<string, unknown>;
    expect(meta.issuer).toBe(issuer);
    expect(meta.client_id_metadata_document_supported).toBe(true);
    expect(meta.code_challenge_methods_supported).toContain("S256");
    expect(meta.token_endpoint_auth_methods_supported).toContain("none");
    expect(meta.registration_endpoint).toBe(`${issuer}/reg`);
    const oauthMeta = await fetch(`${issuer}/.well-known/oauth-authorization-server`);
    expect(oauthMeta.status).toBe(200);
  });

  it("issues a web audience JWT for web-spa and rotates refresh tokens", async () => {
    const { body, headers } = await fullFlow("web-spa", WEB_CALLBACK, {});
    expect(headers.get("access-control-allow-origin")).toBe(WEB_URL);
    const verified = await verifyAccessToken(body.access_token ?? "");
    expect(verified.payload.aud).toBe(WEB_URL);
    expect(verified.payload.sub).toBe("alice");
    const refreshed = await fetch(`${issuer}/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", client_id: "web-spa", refresh_token: body.refresh_token ?? "" }),
    });
    expect(refreshed.status).toBe(200);
    const next = (await refreshed.json()) as Record<string, string>;
    expect(next.refresh_token).toBeTruthy();
    expect(next.refresh_token).not.toBe(body.refresh_token);
    expect((await verifyAccessToken(next.access_token ?? "")).payload.aud).toBe(WEB_URL);
  });

  it("issues an MCP audience JWT when resource is the MCP URL", async () => {
    const { body } = await fullFlow("web-spa", WEB_CALLBACK, { resource: MCP_URL });
    const verified = await verifyAccessToken(body.access_token ?? "");
    expect(verified.payload.aud).toBe(MCP_URL);
  });

  it("rejects unknown resources", async () => {
    const browser = new Browser();
    const params = new URLSearchParams({
      client_id: "web-spa",
      response_type: "code",
      redirect_uri: WEB_CALLBACK,
      scope: "openid",
      code_challenge: "a".repeat(43),
      code_challenge_method: "S256",
      resource: `${MCP_URL}/`,
    });
    const response = await browser.request(`${issuer}/auth?${params}`);
    expect(response.status).not.toBe(200);
    expect(await response.text()).toMatch(/invalid_target/);
  });

  it("rejects a wrong password", async () => {
    const browser = new Browser();
    const { html } = await authorize(browser, "web-spa", WEB_CALLBACK, {});
    const action = /action="([^"]+)"/.exec(html)?.[1] ?? "";
    const response = await browser.post(`${issuer}${action}`, { username: "alice", password: "nope" });
    expect(response.status).toBe(401);
    expect(await response.text()).toContain("Wrong username or password");
  });

  it("registers a DCR client with the Claude redirect URI", async () => {
    const response = await fetch(`${issuer}/reg`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Claude",
        redirect_uris: [CLAUDE_CALLBACK],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      }),
    });
    expect(response.status).toBe(201);
    const client = (await response.json()) as { client_id: string; redirect_uris: string[] };
    expect(client.redirect_uris).toEqual([CLAUDE_CALLBACK]);
    const flow = await fullFlow(client.client_id, CLAUDE_CALLBACK, { resource: MCP_URL });
    expect((await verifyAccessToken(flow.body.access_token ?? "")).payload.aud).toBe(MCP_URL);
  });

  it("defaults non-web clients without resource to an MCP audience JWT", async () => {
    const response = await fetch(`${issuer}/reg`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Claude",
        redirect_uris: [CLAUDE_CALLBACK],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      }),
    });
    const client = (await response.json()) as { client_id: string };
    const flow = await fullFlow(client.client_id, CLAUDE_CALLBACK, {});
    expect((await verifyAccessToken(flow.body.access_token ?? "")).payload.aud).toBe(MCP_URL);
  });
});
