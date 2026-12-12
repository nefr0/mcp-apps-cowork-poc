import request from "supertest";
import { createLocalJWKSet, exportJWK, generateKeyPair, jwtVerify, SignJWT, type JWK } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { loadEnv, type Env } from "@poc/shared";
import { createApp, createMcpAuth, createTokenIssuer, subFromContext } from "../src/http";

const ENV_SOURCE = {
  NODE_ENV: "test",
  PUBLIC_WEB_URL: "https://web.example.test",
  PUBLIC_MCP_URL: "https://mcp.example.test/mcp",
  PUBLIC_AUTH_URL: "https://auth.example.test",
};
const MCP_HEADERS = { Accept: "application/json, text/event-stream", "Content-Type": "application/json" };
const INITIALIZE = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } },
};

let env: Env;
let signToken: (claims?: { aud?: string; iss?: string; ttlSec?: number }) => Promise<string>;
let app: ReturnType<typeof createApp>;

function register(server: McpServer): void {
  registerAppTool(
    server,
    "whoami",
    { inputSchema: z.object({}), _meta: { ui: { visibility: ["app"] } } },
    async (_args, ctx) => ({ content: [{ type: "text", text: subFromContext(ctx) }] }),
  );
}

function sseJson(text: string): { result?: Record<string, unknown> } {
  const line = text.split("\n").find((entry) => entry.startsWith("data:"));
  return JSON.parse((line ?? text).replace(/^data:\s*/, ""));
}

async function rpc(token: string, body: object): Promise<request.Response> {
  return request(app).post("/mcp").set(MCP_HEADERS).set("Authorization", `Bearer ${token}`).send(body);
}

beforeAll(async () => {
  env = loadEnv("mcp", ENV_SOURCE);
  const idp = await generateKeyPair("ES256");
  const publicJwk: JWK = { ...(await exportJWK(idp.publicKey)), kid: "idp-1", alg: "ES256" };
  signToken = (claims = {}) =>
    new SignJWT({ client_id: "web-spa", scope: "openid" })
      .setProtectedHeader({ alg: "ES256", kid: "idp-1" })
      .setIssuer(claims.iss ?? env.publicAuthUrl)
      .setAudience(claims.aud ?? env.publicMcpUrl)
      .setSubject("user-1")
      .setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) + (claims.ttlSec ?? 300))
      .sign(idp.privateKey);
  const auth = createMcpAuth(env, { keys: createLocalJWKSet({ keys: [publicJwk] }) });
  app = createApp({ env, auth, issuer: createTokenIssuer(env), register });
});

describe("auth challenge", () => {
  it("rejects a missing token with resource_metadata", async () => {
    const res = await request(app).post("/mcp").set(MCP_HEADERS).send(INITIALIZE);
    expect(res.status).toBe(401);
    expect(res.headers["www-authenticate"]).toBe(
      'Bearer resource_metadata="https://mcp.example.test/.well-known/oauth-protected-resource"',
    );
  });

  it.each([
    ["wrong audience", { aud: "https://web.example.test" }],
    ["wrong issuer", { iss: "https://evil.example.test" }],
    ["expired", { ttlSec: -60 }],
  ])("rejects a token with %s", async (_name, claims) => {
    const res = await rpc(await signToken(claims), INITIALIZE);
    expect(res.status).toBe(401);
    expect(res.headers["www-authenticate"]).toContain("resource_metadata=");
  });

  it("rejects garbage tokens", async () => {
    expect((await rpc("not-a-jwt", INITIALIZE)).status).toBe(401);
  });
});

describe("protected resource metadata", () => {
  it.each(["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"])(
    "serves %s",
    async (path) => {
      const res = await request(app).get(path);
      expect(res.status).toBe(200);
      expect(res.headers["access-control-allow-origin"]).toBe("*");
      expect(res.body).toMatchObject({
        resource: "https://mcp.example.test/mcp",
        authorization_servers: ["https://auth.example.test"],
        bearer_methods_supported: ["header"],
      });
      expect(res.body.scopes_supported).toBeInstanceOf(Array);
    },
  );

  it("answers CORS preflight on /.well-known", async () => {
    const res = await request(app).options("/.well-known/oauth-protected-resource").set("Origin", "https://claude.ai");
    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe("*");
  });
});

describe("POST /mcp", () => {
  it("initializes, lists tools and exposes sub to handlers", async () => {
    const token = await signToken();
    const init = await rpc(token, INITIALIZE);
    expect(init.status).toBe(200);
    expect(sseJson(init.text).result).toHaveProperty("serverInfo");

    const list = await rpc(token, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect(list.status).toBe(200);
    const tools = sseJson(list.text).result?.tools as { name: string; _meta?: { ui?: unknown } }[];
    expect(tools.map((tool) => tool.name)).toEqual(["whoami"]);
    expect(tools[0]?._meta?.ui).toMatchObject({ visibility: ["app"] });

    const call = await rpc(token, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "whoami", arguments: {} },
    });
    expect(sseJson(call.text).result?.content).toEqual([{ type: "text", text: "user-1" }]);
  });

  it("answers GET and DELETE with 405 when authenticated", async () => {
    const token = await signToken();
    for (const method of ["get", "delete"] as const) {
      const res = await request(app)[method]("/mcp").set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(405);
    }
  });

  it("returns a JSON-RPC parse error for a malformed body", async () => {
    const res = await request(app)
      .post("/mcp")
      .set(MCP_HEADERS)
      .set("Authorization", `Bearer ${await signToken()}`)
      .send("{nope");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(-32700);
  });
});

describe("token issuer", () => {
  it("serves jwks that verify minted ui tokens for the web audience", async () => {
    const issuer = createTokenIssuer(env);
    const { token, exp } = await issuer.mintUiToken("user-1", "view-9");
    const jwks = await request(app).get("/.well-known/jwks.json");
    expect(jwks.status).toBe(200);
    expect(JSON.stringify(jwks.body)).not.toContain('"d"');
    const { payload, protectedHeader } = await jwtVerify(token, createLocalJWKSet(jwks.body), {
      issuer: env.publicMcpUrl,
      audience: env.publicWebUrl,
    });
    expect(payload).toMatchObject({ sub: "user-1", view_id: "view-9", exp });
    expect(exp - (payload.iat ?? 0)).toBe(300);
    expect(protectedHeader.alg).toBe("ES256");
  });

  it("mints api tokens that live two minutes", async () => {
    const token = await createTokenIssuer(env).mintApiToken("user-1");
    const jwks = await request(app).get("/.well-known/jwks.json");
    const { payload } = await jwtVerify(token, createLocalJWKSet(jwks.body), { audience: env.publicWebUrl });
    expect((payload.exp ?? 0) - (payload.iat ?? 0)).toBe(120);
    expect(payload.view_id).toBeUndefined();
  });

  it("reports health", async () => {
    expect((await request(app).get("/healthz")).body).toEqual({ ok: true });
  });
});
