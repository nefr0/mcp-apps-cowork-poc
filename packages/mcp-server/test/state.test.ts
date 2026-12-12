import { describe, expect, it } from "vitest";
import { byteLength, type StateEvent, type SyncUiStateInput } from "@poc/shared";
import { createStateStore } from "../src/state";

const SUB = "user-a";

function event(kind: StateEvent["kind"], timestamp: number, extra: Record<string, unknown> = {}): StateEvent {
  return { kind, summary: `${kind} ${timestamp}`, ts: timestamp, ...extra } as StateEvent;
}

function sync(viewId: string, events: StateEvent[], snapshot: Record<string, unknown> = {}): SyncUiStateInput {
  return { viewId, snapshot, events };
}

describe("createStateStore", () => {
  it("keeps the newest 200 events per sub and evicts the oldest", () => {
    const store = createStateStore();
    const events = Array.from({ length: 201 }, (_, index) => event("fetch", index + 1));
    store.sync(SUB, sync("v1", events));
    const result = store.query(SUB, { source: "backend", detail: "summary", limit: 50 });
    expect(result.backend?.[0]?.ts).toBe(201);
    const all = store.query(SUB, { source: "backend", detail: "summary", since: 0, limit: 50 });
    expect(all.backend?.map((item) => item.ts)).toEqual(Array.from({ length: 50 }, (_, index) => 201 - index));
  });

  it("applies since and limit, newest first with default limit 20", () => {
    const store = createStateStore();
    store.sync(SUB, sync("v1", Array.from({ length: 30 }, (_, index) => event("calc", index + 1))));
    const defaults = store.query(SUB, { source: "backend", detail: "summary" });
    expect(defaults.backend).toHaveLength(20);
    expect(defaults.backend?.[0]?.ts).toBe(30);
    const limited = store.query(SUB, { source: "backend", detail: "summary", limit: 3 });
    expect(limited.backend?.map((item) => item.ts)).toEqual([30, 29, 28]);
    const since = store.query(SUB, { source: "backend", detail: "summary", since: 27, limit: 50 });
    expect(since.backend?.map((item) => item.ts)).toEqual([30, 29, 28, 27]);
  });

  it("classifies fetch and calc as backend and action as user", () => {
    const store = createStateStore();
    store.sync(SUB, sync("v1", [event("fetch", 1), event("calc", 2), event("action", 3)]));
    const backend = store.query(SUB, { source: "backend", detail: "summary" });
    expect(backend.backend?.map((item) => item.kind)).toEqual(["calc", "fetch"]);
    expect(backend.user).toBeUndefined();
    const user = store.query(SUB, { source: "user", detail: "summary" });
    expect(user.user?.map((item) => item.kind)).toEqual(["action"]);
    expect(user.backend).toBeUndefined();
    const both = store.query(SUB, { source: "both", detail: "summary" });
    expect(both.backend).toHaveLength(2);
    expect(both.user).toHaveLength(1);
  });

  it("returns only summary fields unless detail is raw", () => {
    const store = createStateStore();
    store.sync(SUB, sync("v1", [event("fetch", 1, { data: { rows: 5 } })]));
    const summary = store.query(SUB, { source: "backend", detail: "summary" }).backend?.[0];
    expect(summary).toEqual({ kind: "fetch", summary: "fetch 1", ts: 1 });
    const raw = store.query(SUB, { source: "backend", detail: "raw" }).backend?.[0];
    expect(raw).toMatchObject({ kind: "fetch", summary: "fetch 1", ts: 1, data: { rows: 5 } });
  });

  it("treats the latest synced view as current for filters and snapshot", () => {
    const store = createStateStore();
    expect(store.currentFilters(SUB)).toEqual({});
    store.sync(SUB, sync("v1", [], { filters: { region: "na" } }));
    expect(store.currentFilters(SUB)).toEqual({ region: "na" });
    store.sync(SUB, sync("v2", [], { filters: { category: "software", status: "paid" } }));
    expect(store.currentFilters(SUB)).toEqual({ category: "software", status: "paid" });
    expect(store.query(SUB, { source: "both", detail: "summary" }).snapshot).toEqual({
      filters: { category: "software", status: "paid" },
    });
  });

  it("returns no filters for a snapshot without valid filters", () => {
    const store = createStateStore();
    store.sync(SUB, sync("v1", [], { filters: { region: "mars" } }));
    expect(store.currentFilters(SUB)).toEqual({});
  });

  it("numbers saved snapshots per sub and keeps summaries under 1500 bytes", () => {
    const store = createStateStore();
    store.sync(SUB, sync("v1", [], { big: "x".repeat(5000) }));
    const first = store.saveSnapshot(SUB, { label: "first" });
    const second = store.saveSnapshot(SUB, { label: "second" });
    expect(first.id).toBe("snap_1");
    expect(second.id).toBe("snap_2");
    expect(first.status).toBe("ok");
    expect(byteLength(first.summary)).toBeLessThanOrEqual(1500);
    expect(store.saveSnapshot("user-b", { label: "other" }).id).toBe("snap_1");
  });

  it("isolates state between subs", () => {
    const store = createStateStore();
    store.sync("user-a", sync("v1", [event("fetch", 1)], { filters: { region: "na" } }));
    store.sync("user-b", sync("v9", [event("action", 2)]));
    expect(store.currentFilters("user-a")).toEqual({ region: "na" });
    expect(store.currentFilters("user-b")).toEqual({});
    expect(store.query("user-a", { source: "user", detail: "summary" }).user).toEqual([]);
    expect(store.query("user-b", { source: "backend", detail: "summary" }).backend).toEqual([]);
    expect(store.query("user-c", { source: "both", detail: "summary" })).toEqual({
      status: "ok",
      filters: {},
      backend: [],
      user: [],
    });
  });
});
