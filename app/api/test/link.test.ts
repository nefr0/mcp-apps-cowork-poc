import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startHarness, type Harness } from "./helpers";

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(() => h.close());

const json = (body: unknown) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

async function createCode(): Promise<string> {
  const res = await fetch(`${h.base}/api/auth/link`, { method: "POST" });
  expect(res.status).toBe(201);
  return ((await res.json()) as { code: string }).code;
}

describe("link login", () => {
  it("round trip: create, pending, submit, poll once", async () => {
    const code = await createCode();
    expect(code).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const pending = await fetch(`${h.base}/api/auth/link/${code}`);
    expect(await pending.json()).toEqual({ status: "pending" });

    const token = await h.signIdp();
    const submit = await fetch(`${h.base}/api/auth/link/${code}`, json({ token }));
    expect(submit.status).toBe(204);

    const polled = await fetch(`${h.base}/api/auth/link/${code}`);
    const body = (await polled.json()) as { status: string; token: string; exp: number };
    expect(body.status).toBe("ok");
    expect(body.token).toBe(token);
    expect(body.exp).toBeGreaterThan(Date.now() / 1000);

    expect((await fetch(`${h.base}/api/auth/link/${code}`)).status).toBe(404);
    const me = await fetch(`${h.base}/api/me`, { headers: { Authorization: `Bearer ${body.token}` } });
    expect(me.status).toBe(200);
  });

  it("rejects wrong audience, MCP-issued and garbage tokens", async () => {
    const code = await createCode();
    for (const token of [await h.signIdp({ aud: "https://other.test" }), await h.signMcp(), "junk"]) {
      const res = await fetch(`${h.base}/api/auth/link/${code}`, json({ token }));
      expect(res.status).toBe(401);
    }
    expect(await (await fetch(`${h.base}/api/auth/link/${code}`)).json()).toEqual({ status: "pending" });
  });

  it("unknown code is 404 on poll and submit", async () => {
    const code = "A".repeat(22);
    expect((await fetch(`${h.base}/api/auth/link/${code}`)).status).toBe(404);
    const res = await fetch(`${h.base}/api/auth/link/${code}`, json({ token: await h.signIdp() }));
    expect(res.status).toBe(404);
  });

  it("missing token body is 400", async () => {
    const code = await createCode();
    expect((await fetch(`${h.base}/api/auth/link/${code}`, json({}))).status).toBe(400);
  });
});
