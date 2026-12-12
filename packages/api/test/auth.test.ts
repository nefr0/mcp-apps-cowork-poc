import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startHarness, type Harness } from "./helpers";

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(() => h.close());

const bearer = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

describe("auth", () => {
  it("401 without token, with WWW-Authenticate", async () => {
    const res = await fetch(`${h.base}/api/me`);
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toMatch(/^Bearer/);
    expect(await res.json()).toMatchObject({ error: "unauthorized" });
  });

  it("200 with IdP-issued token", async () => {
    const res = await fetch(`${h.base}/api/me`, bearer(await h.signIdp()));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sub: "user-1", iss: h.env.publicAuthUrl });
  });

  it("200 with MCP-issued token", async () => {
    const res = await fetch(`${h.base}/api/me`, bearer(await h.signMcp({ sub: "user-2" })));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sub: "user-2", iss: h.env.publicMcpUrl });
  });

  it("401 on wrong audience", async () => {
    const res = await fetch(`${h.base}/api/me`, bearer(await h.signIdp({ aud: "https://other.test" })));
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain("invalid_token");
  });

  it("401 on untrusted issuer", async () => {
    const res = await fetch(`${h.base}/api/me`, bearer(await h.signIdp({ iss: "https://evil.test" })));
    expect(res.status).toBe(401);
  });

  it("401 when key does not match the claimed issuer", async () => {
    const forged = await h.signMcp({ iss: h.env.publicAuthUrl });
    const res = await fetch(`${h.base}/api/me`, bearer(forged));
    expect(res.status).toBe(401);
  });

  it("401 on garbage token", async () => {
    const res = await fetch(`${h.base}/api/me`, bearer("not-a-jwt"));
    expect(res.status).toBe(401);
  });

  it("healthz is public", async () => {
    expect((await fetch(`${h.base}/healthz`)).status).toBe(200);
  });

  it("unknown api path with token is 404 json", async () => {
    const res = await fetch(`${h.base}/api/nope`, bearer(await h.signIdp()));
    expect(res.status).toBe(404);
  });
});
