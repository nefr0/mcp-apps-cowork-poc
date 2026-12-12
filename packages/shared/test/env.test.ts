import { describe, expect, it } from "vitest";
import { computeUiDomain, loadEnv } from "../src";

describe("loadEnv", () => {
  it("applies dev defaults per service", () => {
    const web = loadEnv("web", {});
    expect(web.port).toBe(8811);
    expect(web.publicWebUrl).toBe("http://localhost:8811");
    expect(web.publicMcpUrl).toBe("http://localhost:8812/mcp");
    expect(web.publicAuthUrl).toBe("http://localhost:8813");
    expect(loadEnv("mcp", {}).port).toBe(8812);
    expect(loadEnv("auth", {}).port).toBe(8813);
    expect(loadEnv("web", { PORT: "9000" }).port).toBe(9000);
  });

  it("generates ephemeral keys outside production", () => {
    const auth = loadEnv("auth", {});
    expect(auth.oidcJwks?.keys[0]).toMatchObject({ kty: "RSA", alg: "RS256", use: "sig" });
    expect(auth.oidcJwks?.keys[0]?.kid).toBeTruthy();
    expect(auth.oidcCookieKeys?.length).toBeGreaterThan(0);
    const mcp = loadEnv("mcp", {});
    expect(mcp.mcpMintJwk).toMatchObject({ kty: "EC", crv: "P-256", alg: "ES256" });
    expect(mcp.mcpMintJwk?.d).toBeTruthy();
  });

  it("throws in production and names variables without values", () => {
    expect(() => loadEnv("mcp", { NODE_ENV: "production" })).toThrow(
      /PUBLIC_WEB_URL.*PUBLIC_MCP_URL.*PUBLIC_AUTH_URL.*MCP_MINT_JWK_PRIVATE/,
    );
    const secret = "super-secret-value";
    try {
      loadEnv("auth", { NODE_ENV: "production", DEMO_USER_PASSWORD: secret });
      expect.unreachable();
    } catch (error) {
      expect(String(error)).toContain("OIDC_JWKS_PRIVATE");
      expect(String(error)).not.toContain(secret);
    }
  });

  it("accepts a complete production env", () => {
    const env = loadEnv("mcp", {
      NODE_ENV: "production",
      PUBLIC_WEB_URL: "https://web.example.test/",
      PUBLIC_MCP_URL: "https://mcp.example.test/mcp",
      PUBLIC_AUTH_URL: "https://auth.example.test",
      MCP_MINT_JWK_PRIVATE: JSON.stringify({ kty: "EC", crv: "P-256", x: "x", y: "y", d: "d" }),
    });
    expect(env.production).toBe(true);
    expect(env.publicWebUrl).toBe("https://web.example.test");
    expect(env.mcpOrigin).toBe("https://mcp.example.test");
  });

  it("computes ui domain and frame ancestors from the MCP URL", () => {
    const env = loadEnv("mcp", { PUBLIC_MCP_URL: "https://mcp.example.test/mcp" });
    expect(env.uiDomain).toBe(computeUiDomain("https://mcp.example.test/mcp"));
    expect(env.uiDomain).toMatch(/^[0-9a-f]{32}\.claudemcpcontent\.com$/);
    expect(env.frameAncestors).toBe(`https://claude.ai https://${env.uiDomain}`);
    expect(loadEnv("mcp", { UI_DOMAIN: "x.test" }).uiDomain).toBe("x.test");
    expect(computeUiDomain("https://a.test/mcp")).not.toBe(computeUiDomain("https://a.test/mcp/"));
  });

  it("parses flags and numbers", () => {
    const env = loadEnv("web", { OPEN_WAIT_MS: "5000", ALLOW_INFRAME_LOGIN: "true" });
    expect(env.openWaitMs).toBe(5000);
    expect(env.allowInframeLogin).toBe(true);
    expect(loadEnv("web", {}).openWaitMs).toBe(20000);
    expect(() => loadEnv("web", { OPEN_WAIT_MS: "abc" })).toThrow(/OPEN_WAIT_MS/);
  });
});
