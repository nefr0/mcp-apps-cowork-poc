import { describe, expect, it } from "vitest";
import { byteLength, isGroupList, summarize } from "../src";
import type { Order } from "../src";

function generateOrders(count: number): Order[] {
  const regions = ["na", "emea", "apac", "latam"] as const;
  const categories = ["hardware", "software", "services", "support"] as const;
  const statuses = ["paid", "pending", "refunded", "cancelled"] as const;
  return Array.from({ length: count }, (_, index) => ({
    id: `ord-${String(index).padStart(5, "0")}`,
    date: `2026-0${(index % 9) + 1}-1${index % 9}`,
    region: regions[index % 4]!,
    category: categories[(index >> 2) % 4]!,
    status: statuses[(index >> 4) % 4]!,
    product_id: `prod-${index % 40}`,
    customer: `Customer number ${index} with a fairly long display name`,
    quantity: (index % 7) + 1,
    amount: 19.99 * ((index % 13) + 1),
  }));
}

describe("summarize", () => {
  it("keeps 5000 generated rows under 1500 bytes", () => {
    const rows = generateOrders(5000);
    const page = { rows, page: 1, page_size: 5000, total: 5000 };
    for (const data of [rows, page]) {
      const text = summarize("fetch", data);
      expect(byteLength(text)).toBeLessThan(1500);
      expect(text.startsWith("fetch ")).toBe(true);
      expect(text).toContain("5000");
    }
  });

  it("returns small payloads unchanged apart from the kind prefix", () => {
    expect(summarize("action", { applied: true })).toBe('action {"applied":true}');
  });

  it("honours a tiny budget with multibyte text", () => {
    const text = summarize("calc", { note: "é".repeat(5000) }, 100);
    expect(byteLength(text)).toBeLessThanOrEqual(100);
  });

  it("handles undefined and wide objects", () => {
    expect(summarize("calc", undefined)).toBe("calc undefined");
    const wide = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`key${i}`, "x".repeat(100)]));
    expect(byteLength(summarize("calc", wide))).toBeLessThan(1500);
  });

  it("keeps every group of 4 regions and 12 months while rows are cut", () => {
    const regions = ["na", "emea", "apac", "latam"].map((key, index) => ({ key, value: 4000 - index * 100, count: 10 + index }));
    const months = Array.from({ length: 12 }, (_, index) => ({ key: `2026-${String(index + 1).padStart(2, "0")}`, value: 100 + index, count: 5 }));
    const rows = generateOrders(400);
    const text = summarize("fetch", { rows, byRegion: { total: 1, groups: regions }, byMonth: { total: 2, groups: months } });
    expect(byteLength(text)).toBeLessThanOrEqual(1500);
    for (const region of regions) expect(text).toContain(`"key":"${region.key}"`);
    for (const month of months) expect(text).toContain(`"key":"${month.key}"`);
    expect(text).toContain("400");
  });

  it("keeps groups where the depth limit would collapse arrays", () => {
    const groups = [{ key: "emea", value: 1, count: 1 }, { key: "na", value: 2, count: 2 }, { key: "apac", value: 3, count: 3 }, { key: "latam", value: 4, count: 4 }];
    const text = summarize("calc", { big: "z".repeat(3000), stats: { groups } });
    expect(text).toContain("latam");
  });

  it("recognises only short key/value lists as groups", () => {
    expect(isGroupList([{ key: "a", value: 1 }])).toBe(true);
    expect(isGroupList([])).toBe(false);
    expect(isGroupList([{ id: "a" }])).toBe(false);
    expect(isGroupList(Array.from({ length: 13 }, (_, index) => ({ key: String(index), value: index })))).toBe(false);
  });
});
