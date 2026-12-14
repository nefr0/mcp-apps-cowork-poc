import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { ApplyResult, Me, OrdersPage, Product, Stats } from "@poc/shared";
import { z } from "zod";
import { createDataRouter } from "../src/routes";

function buildApp(sub: string | null = "alice") {
  const app = express();
  app.use((req, _res, next) => {
    if (sub !== null) req.auth = { sub, iss: "test" };
    next();
  });
  app.use("/api", createDataRouter());
  return app;
}

const app = buildApp();

describe("GET /api/me", () => {
  it("maps known users and falls back to sub", async () => {
    expect(Me.parse((await request(app).get("/api/me")).body)).toEqual({ sub: "alice", name: "Alice" });
    expect((await request(buildApp("zed")).get("/api/me")).body).toEqual({ sub: "zed", name: "zed" });
  });

  it("401 without req.auth", async () => {
    expect((await request(buildApp(null)).get("/api/me")).status).toBe(401);
  });
});

describe("GET /api/orders", () => {
  it("returns a schema-valid page with defaults", async () => {
    const res = await request(app).get("/api/orders");
    expect(res.status).toBe(200);
    const page = OrdersPage.parse(res.body);
    expect(page.rows).toHaveLength(50);
    expect(page.total).toBe(5000);
    expect(page.page).toBe(1);
  });

  it("is deterministic across calls", async () => {
    const first = OrdersPage.parse((await request(app).get("/api/orders")).body);
    const second = OrdersPage.parse((await request(buildApp("bob")).get("/api/orders")).body);
    expect(first.rows[0]?.id).toBe(second.rows[0]?.id);
  });

  it("filters, sorts and pages", async () => {
    const all = OrdersPage.parse((await request(app).get("/api/orders")).body);
    const res = await request(app).get("/api/orders?region=apac&status=paid&sort=-amount&page=2&page_size=10");
    const page = OrdersPage.parse(res.body);
    expect(page.total).toBeLessThan(all.total);
    expect(page.page).toBe(2);
    expect(page.rows).toHaveLength(10);
    expect(page.rows.every((row) => row.region === "apac" && row.status === "paid")).toBe(true);
  });

  it.each(["page_size=201", "page=0", "region=mars", "page=abc", "date_from=yesterday"])("400 on %s", async (query) => {
    const res = await request(app).get(`/api/orders?${query}`);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("invalid_request");
    expect(res.body.issues.length).toBeGreaterThan(0);
  });
});

describe("GET /api/stats", () => {
  it("total equals sum of groups", async () => {
    const res = await request(app).get("/api/stats?metric=revenue&group_by=region");
    const stats = Stats.parse(res.body);
    expect(stats.groups).toHaveLength(4);
    expect(stats.groups.reduce((acc, group) => acc + group.value, 0)).toBeCloseTo(stats.total, 6);
  });

  it("defaults metric to revenue and rejects bad group_by", async () => {
    expect(Stats.parse((await request(app).get("/api/stats")).body).metric).toBe("revenue");
    expect((await request(app).get("/api/stats?group_by=color")).status).toBe(400);
  });
});

describe("GET /api/products", () => {
  it("lists schema-valid products", async () => {
    const products = z.array(Product).parse((await request(app).get("/api/products")).body);
    expect(products.length).toBe(40);
  });
});

describe("POST /api/actions/apply", () => {
  it("applies filters", async () => {
    const res = await request(app).post("/api/actions/apply").send({ filters: { region: "na" } });
    expect(res.status).toBe(200);
    const result = ApplyResult.parse(res.body);
    const orders = OrdersPage.parse((await request(app).get("/api/orders?region=na")).body);
    expect(result.matched).toBe(orders.total);
  });

  it("400 on invalid body and malformed JSON", async () => {
    expect((await request(app).post("/api/actions/apply").send({ filters: { region: "mars" } })).status).toBe(400);
    expect((await request(app).post("/api/actions/apply").send({})).status).toBe(400);
    const bad = await request(app).post("/api/actions/apply").set("Content-Type", "application/json").send("{oops");
    expect(bad.status).toBe(400);
  });
});
