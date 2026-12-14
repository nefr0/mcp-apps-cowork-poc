import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startHarness, type Harness } from "./helpers";

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(() => h.close());

describe("createApp", () => {
  it("healthz answers and hides express", async () => {
    const res = await fetch(`${h.base}/healthz`);
    expect(await res.json()).toEqual({ ok: true, service: "api" });
    expect(res.headers.get("x-powered-by")).toBeNull();
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("data router is mounted under /api behind auth", async () => {
    expect((await fetch(`${h.base}/api/me`)).status).toBe(401);
    const res = await fetch(`${h.base}/api/me`, { headers: { Authorization: `Bearer ${await h.signIdp()}` } });
    expect(res.status).toBe(200);
  });
});
