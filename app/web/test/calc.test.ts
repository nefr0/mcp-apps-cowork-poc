import type { Stats } from "@poc/shared/browser";
import { describe, expect, it } from "vitest";
import { calculate } from "../src/data/calc";

function monthly(values: Record<string, number>): Stats {
  const groups = Object.entries(values).map(([key, value]) => ({ key, value, count: 1 }));
  return { metric: "revenue", group_by: "month", total: 0, count: 0, groups };
}

const MID_DECEMBER = new Date("2026-12-13T10:00:00Z");

describe("calculate month-on-month growth", () => {
  it("compares the last complete month with the one before, not the partial current month", () => {
    const byMonth = monthly({ "2026-10": 1000, "2026-11": 1200, "2026-12": 353 });
    const result = calculate(undefined, byMonth, undefined, MID_DECEMBER);
    expect(result.growthPct).toBeCloseTo(20);
    expect(result.latestMonth).toBe("2026-11");
    expect(result.previousMonth).toBe("2026-10");
    expect(result.partialMonth).toBe("2026-12");
  });

  it("sorts months before picking the last complete pair", () => {
    const byMonth = monthly({ "2026-12": 5, "2026-10": 200, "2026-11": 100 });
    const result = calculate(undefined, byMonth, undefined, MID_DECEMBER);
    expect(result.growthPct).toBeCloseTo(-50);
    expect([result.previousMonth, result.latestMonth]).toEqual(["2026-10", "2026-11"]);
  });

  it("uses the final two months when none is in progress", () => {
    const byMonth = monthly({ "2026-09": 100, "2026-10": 150 });
    const result = calculate(undefined, byMonth, undefined, MID_DECEMBER);
    expect(result.growthPct).toBeCloseTo(50);
    expect(result.partialMonth).toBeNull();
  });

  it("returns no growth with fewer than two complete months", () => {
    const byMonth = monthly({ "2026-11": 100, "2026-12": 10 });
    const result = calculate(undefined, byMonth, undefined, MID_DECEMBER);
    expect(result.growthPct).toBeNull();
    expect(result.latestMonth).toBe("2026-11");
    expect(result.previousMonth).toBeNull();
    expect(result.partialMonth).toBe("2026-12");
  });

  it("returns no growth when the base month is zero", () => {
    const result = calculate(undefined, monthly({ "2026-10": 0, "2026-11": 5 }), undefined, MID_DECEMBER);
    expect(result.growthPct).toBeNull();
  });
});
