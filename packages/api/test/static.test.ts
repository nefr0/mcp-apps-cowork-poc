import { readFileSync } from "node:fs";
import { get } from "node:http";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startHarness, type Harness } from "./helpers";

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(() => h.close());

function logLines(file: string): Record<string, unknown>[] {
  try {
    return readFileSync(join(h.logDir, file), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

describe("static", () => {
  it("assets are immutable, cors-readable and logged", async () => {
    const res = await fetch(`${h.base}/assets/x.js?v=view-9`, {
      headers: { Origin: h.env.webOrigin, "Sec-Fetch-Dest": "script", "CF-Ray": "ray-1" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("cloudflare-cdn-cache-control")).toBe("no-store");
    expect(res.headers.get("etag")).toBeTruthy();
    expect(res.headers.get("access-control-allow-origin")).toBe(h.env.webOrigin);
    await vi.waitFor(() => {
      const line = logLines("asset-requests.jsonl").find((entry) => entry.viewId === "view-9");
      expect(line).toMatchObject({ path: "/assets/x.js", status: 200, sec_fetch_dest: "script", cf_ray: "ray-1" });
    });
  });

  it("revalidation logs a 304 with if_none_match", async () => {
    const first = await fetch(`${h.base}/assets/x.js`);
    const etag = first.headers.get("etag") ?? "";
    // fetch adds Cache-Control: no-cache when If-None-Match is set, which defeats 304.
    const status = await new Promise<number>((resolve) => {
      get(`${h.base}/assets/x.js`, { headers: { "If-None-Match": etag, "X-View-Id": "view-304" } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
    });
    expect(status).toBe(304);
    await vi.waitFor(() => {
      const line = logLines("asset-requests.jsonl").find((entry) => entry.viewId === "view-304");
      expect(line).toMatchObject({ status: 304, if_none_match: etag });
    });
  });

  it("viewId falls back to referer query", async () => {
    await fetch(`${h.base}/assets/x.js`, { headers: { Referer: `${h.env.webOrigin}/?v=from-ref` } });
    await vi.waitFor(() => {
      expect(logLines("asset-requests.jsonl").some((entry) => entry.viewId === "from-ref")).toBe(true);
    });
  });

  it("missing asset is 404, not index.html", async () => {
    const res = await fetch(`${h.base}/assets/missing.js`);
    expect(res.status).toBe(404);
  });

  it("index.html is no-cache with frame-ancestors", async () => {
    const res = await fetch(`${h.base}/index.html`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(res.headers.get("cloudflare-cdn-cache-control")).toBe("no-store");
    expect(res.headers.get("content-security-policy")).toBe(`frame-ancestors ${h.env.frameAncestors}`);
    expect(h.env.frameAncestors).toContain("https://claude.ai");
    expect(res.headers.get("x-frame-options")).toBeNull();
  });

  it("spa fallback serves index.html with same headers", async () => {
    const res = await fetch(`${h.base}/orders/42`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors");
    expect(await res.text()).toContain("<title>x</title>");
  });

  it("cors preflight allows ui domain only", async () => {
    const ui = `https://${h.env.uiDomain}`;
    const ok = await fetch(`${h.base}/api/me`, {
      method: "OPTIONS",
      headers: { Origin: ui, "Access-Control-Request-Headers": "authorization" },
    });
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe(ui);
    expect(ok.headers.get("access-control-allow-headers")).toContain("Authorization");
    const bad = await fetch(`${h.base}/api/me`, { method: "OPTIONS", headers: { Origin: "https://evil.test" } });
    expect(bad.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("telemetry and debug", () => {
  const entries = [
    { name: `${WEB}/assets/x.js`, transferSize: 0, encodedBodySize: 20, duration: 1, initiatorType: "script" },
    { name: `${WEB}/assets/y.js`, transferSize: 300, encodedBodySize: 20, duration: 5, initiatorType: "script" },
  ];

  it("accepts resource timing without a token", async () => {
    const res = await fetch(`${h.base}/api/telemetry/resources`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ viewId: "tv-1", entries }),
    });
    expect(res.status).toBe(202);
    expect(logLines("resource-timing.jsonl").some((line) => line.viewId === "tv-1")).toBe(true);
  });

  it("rejects more than 200 entries and bad shape", async () => {
    const post = (body: unknown) =>
      fetch(`${h.base}/api/telemetry/resources`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    expect((await post({ viewId: "v", entries: Array(201).fill(entries[0]) })).status).toBe(400);
    expect((await post({ viewId: "v", entries: [{ name: 1 }] })).status).toBe(400);
  });

  it("debug summary needs a token and summarizes per asset", async () => {
    expect((await fetch(`${h.base}/api/debug/asset-log`)).status).toBe(401);
    const res = await fetch(`${h.base}/api/debug/asset-log?viewId=view-304`, {
      headers: { Authorization: `Bearer ${await h.signIdp()}` },
    });
    const body = (await res.json()) as { assets: Record<string, { conditional_hits: number; network_hits: number }> };
    expect(body.assets["/assets/x.js"]).toMatchObject({ conditional_hits: 1, network_hits: 0 });

    const timing = await fetch(`${h.base}/api/debug/asset-log?viewId=tv-1`, {
      headers: { Authorization: `Bearer ${await h.signMcp()}` },
    });
    const summary = (await timing.json()) as { resource_timing: Record<string, { cache_hits: number; network: number }> };
    expect(summary.resource_timing[`${WEB}/assets/x.js`]).toMatchObject({ cache_hits: 1, network: 0 });
    expect(summary.resource_timing[`${WEB}/assets/y.js`]).toMatchObject({ cache_hits: 0, network: 1 });
  });
});

const WEB = "https://web.test";
