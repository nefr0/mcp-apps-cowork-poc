import express from "express";
import { describe, expect, it } from "vitest";
import { createLinkRouter } from "../src/link";

describe("link expiry", () => {
  it("code dies after ttl", async () => {
    let clock = 1_000_000;
    const app = express();
    const verifier = { verify: async () => ({ sub: "s", iss: "i" }), verifyIdp: async () => ({ sub: "s", iss: "i" }) };
    app.use("/link", createLinkRouter({ verifier, ttlMs: 300_000, now: () => clock }));
    const server = await new Promise<import("node:http").Server>((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    const { port } = server.address() as import("node:net").AddressInfo;
    const base = `http://127.0.0.1:${port}/link`;
    const { code } = (await (await fetch(base, { method: "POST" })).json()) as { code: string };
    expect((await fetch(`${base}/${code}`)).status).toBe(200);
    clock += 300_001;
    expect((await fetch(`${base}/${code}`)).status).toBe(404);
    server.close();
  });
});
