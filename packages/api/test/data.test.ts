import { describe, expect, it } from "vitest";
import { Order, Product } from "@poc/shared";
import { applyAction, buildProducts, computeStats, createDataset, filterOrders, getLastAction, mulberry32, paginate, sortOrders } from "../src/data";

const TODAY = Date.UTC(2026, 5, 1);
const { orders, products } = createDataset(TODAY);

describe("data generator", () => {
  it("mulberry32 is deterministic", () => {
    const first = mulberry32(7);
    const second = mulberry32(7);
    expect([first(), first(), first()]).toEqual([second(), second(), second()]);
  });

  it("builds 5000 schema-valid orders and ~40 products", () => {
    expect(orders).toHaveLength(5000);
    expect(products).toHaveLength(40);
    for (const order of orders) Order.parse(order);
    for (const product of products) Product.parse(product);
    expect(new Set(products.map((product) => product.category)).size).toBe(4);
    expect(new Set(orders.map((order) => order.id)).size).toBe(5000);
  });

  it("is deterministic for the same day", () => {
    const again = createDataset(TODAY);
    expect(again.orders.slice(0, 20)).toEqual(orders.slice(0, 20));
    expect(again.orders[0]?.id).toBe("ORD-00001");
    expect(buildProducts()).toEqual(products);
  });

  it("spans the last 365 days", () => {
    const dates = orders.map((order) => order.date);
    expect(dates[0] && dates[0] >= "2025-06-01").toBe(true);
    expect(dates.at(-1) && dates.at(-1)! <= "2026-06-01").toBe(true);
  });
});

describe("queries", () => {
  it("filters narrow results", () => {
    const region = filterOrders(orders, { region: "emea" });
    expect(region.length).toBeGreaterThan(0);
    expect(region.length).toBeLessThan(orders.length);
    expect(region.every((order) => order.region === "emea")).toBe(true);
    const narrower = filterOrders(orders, { region: "emea", status: "paid", date_from: "2026-01-01" });
    expect(narrower.length).toBeLessThan(region.length);
    expect(narrower.every((order) => order.status === "paid" && order.date >= "2026-01-01")).toBe(true);
  });

  it("sorts and paginates", () => {
    const sorted = sortOrders(orders, "-amount");
    expect(sorted[0]!.amount).toBeGreaterThanOrEqual(sorted[1]!.amount);
    expect(paginate(sorted, 2, 10)).toEqual(sorted.slice(10, 20));
    expect(paginate(sorted, 999, 10)).toEqual([]);
  });

  it.each(["region", "category", "status", "month"] as const)("stats totals equal group sums by %s", (groupBy) => {
    for (const metric of ["revenue", "orders"] as const) {
      const stats = computeStats(orders, { metric, group_by: groupBy });
      const sum = stats.groups.reduce((acc, group) => acc + group.value, 0);
      expect(sum).toBeCloseTo(stats.total, 6);
      expect(stats.groups.reduce((acc, group) => acc + group.count, 0)).toBe(stats.count);
    }
  });

  it("avg_order is revenue per order", () => {
    const stats = computeStats(orders, { metric: "avg_order" });
    const revenue = computeStats(orders, { metric: "revenue" });
    expect(stats.total).toBeCloseTo(revenue.total / revenue.count, 2);
    expect(stats.groups).toEqual([]);
  });
});

describe("applyAction", () => {
  it("returns matched count and records last action per sub", () => {
    const result = applyAction(orders, "alice", { filters: { category: "software" } }, 123);
    expect(result.status).toBe("applied");
    expect(result.matched).toBe(filterOrders(orders, { category: "software" }).length);
    expect(result.projected_revenue).toBe(result.revenue);
    expect(getLastAction("alice")).toMatchObject({ matched: result.matched, at: 123 });
    expect(getLastAction("bob")).toBeUndefined();
  });
});
