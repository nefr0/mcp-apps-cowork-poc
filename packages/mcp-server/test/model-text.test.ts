import { describe, expect, it } from "vitest";
import { boundedJson, capFor, modelText } from "../src/tools/model-text.js";

const REGIONS = ["na", "emea", "apac", "latam"];

function groups(keys: string[]) {
  return keys.map((key, index) => ({ key, value: 1000 - index, count: index + 1 }));
}

function months(): string[] {
  return Array.from({ length: 12 }, (_, index) => `2026-${String(index + 1).padStart(2, "0")}`);
}

describe("model text group retention", () => {
  it("drops rows before any group when the result is over the cap", () => {
    const rows = Array.from({ length: 80 }, (_, index) => ({ id: `ord-${index}`, customer: "x".repeat(40), amount: index }));
    const result = { status: "ok", rows, stats: { metric: "revenue", total: 1, count: 80, groups: groups(REGIONS) } };
    const text = modelText("query_sales_data", "Sales data query (ok).", result);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(capFor("query_sales_data"));
    const parsed = JSON.parse(text.split("\n")[1] ?? "") as { truncated?: boolean; stats: { groups: { key: string }[] } };
    expect(parsed.truncated).toBe(true);
    expect(parsed.stats.groups.map((group) => group.key)).toEqual(REGIONS);
  });

  it("keeps 4 regions and 12 months whole next to a large list of events", () => {
    const backend = Array.from({ length: 60 }, (_, index) => ({ kind: "fetch", ts: index, summary: `event ${index} ${"y".repeat(40)}` }));
    const result = { status: "ok", backend, byRegion: groups(REGIONS), byMonth: groups(months()) };
    const parsed = JSON.parse(boundedJson(result, 2500)) as { byRegion: unknown[]; byMonth: unknown[]; backend: unknown[] };
    expect(parsed.byRegion).toHaveLength(4);
    expect(parsed.byMonth).toHaveLength(12);
    expect(parsed.backend.length).toBeLessThan(60);
  });
});
