import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRelay, fromWeb, readyRelay, structured, VIEW_ID } from "./fixtures";

const OPEN_ID = "open-9";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

async function started(handlers: Parameters<typeof createRelay>[0] = {}, options: Parameters<typeof createRelay>[1] = {}) {
  const harness = createRelay(handlers, options);
  harness.relay.setToolInput({ open_id: OPEN_ID, mode: "iframe", filters: { region: "emea" } });
  await harness.relay.start();
  return harness;
}

describe("open sequence", () => {
  it("reports shell_ready, answers hello with init and token, reports ready", async () => {
    const { relay, callsTo, posted } = await started();
    expect(callsTo("report_ui_ready")[0]?.arguments).toEqual({
      viewId: VIEW_ID,
      open_id: OPEN_ID,
      status: "pending",
      stage: "shell_ready",
    });

    relay.handle(fromWeb("hello", {}));
    await vi.advanceTimersByTimeAsync(0);
    expect(callsTo("mint_ui_token")[0]?.arguments).toEqual({ viewId: VIEW_ID });
    expect(posted.map((message) => message.type)).toEqual(["init", "token"]);
    expect(posted[0]?.payload).toEqual({ viewId: VIEW_ID, filters: { region: "emea" }, mode: "iframe" });
    expect(posted[1]?.payload).toEqual({ jwt: "jwt-1", exp: 1234 });
    expect(callsTo("report_ui_ready")[1]?.arguments).toMatchObject({ status: "pending", stage: "site_loaded" });

    relay.handle(fromWeb("ready", { stage: "data_ready" }));
    await vi.advanceTimersByTimeAsync(0);
    expect(callsTo("report_ui_ready")[2]?.arguments).toMatchObject({
      status: "ready",
      stage: "data_ready",
      open_id: OPEN_ID,
    });
    relay.stop();
  });

  it("includes ancestorOrigins in the first report when known", async () => {
    const { callsTo, relay } = createRelay({}, { ancestorOrigins: ["https://claude.ai"] });
    relay.setToolInput({});
    await relay.start();
    expect(callsTo("report_ui_ready")[0]?.arguments).toMatchObject({ ancestorOrigins: ["https://claude.ai"] });
    relay.stop();
  });

  it("carries the host capabilities in the shell_ready report", async () => {
    const caps = { message: { text: {}, image: {} }, updateModelContext: { text: {} }, sandbox: { permissions: {} } };
    const { callsTo, relay } = createRelay({}, {}, caps);
    relay.setToolInput({});
    await relay.start();
    expect(callsTo("report_ui_ready")[0]?.arguments).toMatchObject({
      stage: "shell_ready",
      host: {
        message: ["text", "image"],
        updateModelContext: ["text"],
        sandbox: { permissions: {} },
        version: { name: "fake-host", version: "1.0.0" },
      },
    });
    relay.stop();
  });

  it("waits for tool input but proceeds after the grace period", async () => {
    const { relay, callsTo } = createRelay({}, { inputGraceMs: 500 });
    const startPromise = relay.start();
    await vi.advanceTimersByTimeAsync(499);
    expect(callsTo("report_ui_ready")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    await expect(startPromise).resolves.toBe("iframe");
    expect(callsTo("report_ui_ready")[0]?.arguments).not.toHaveProperty("open_id");
    relay.stop();
  });

  it("refreshes the token on token:request", async () => {
    const { relay, callsTo, posted } = await started();
    relay.handle(fromWeb("token:request", {}));
    await vi.advanceTimersByTimeAsync(0);
    expect(callsTo("mint_ui_token")).toHaveLength(1);
    expect(posted.at(-1)?.type).toBe("token");
    relay.stop();
  });

  it("reports failed when the website sends failed", async () => {
    const { relay, callsTo } = await started();
    relay.handle(fromWeb("failed", { stage: "authed", reason: "login_blocked" }));
    await vi.advanceTimersByTimeAsync(0);
    expect(callsTo("report_ui_ready").at(-1)?.arguments).toMatchObject({
      status: "failed",
      stage: "authed",
      reason: "login_blocked",
    });
    relay.stop();
  });
});

describe("hello watchdog", () => {
  it("reports iframe_no_hello after 8 s without hello", async () => {
    const { relay, callsTo, statuses } = await started();
    await vi.advanceTimersByTimeAsync(7999);
    expect(callsTo("report_ui_ready")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(callsTo("report_ui_ready")[1]?.arguments).toMatchObject({
      status: "failed",
      stage: "site_loaded",
      reason: "iframe_no_hello",
    });
    expect(statuses.at(-1)).toMatchObject({ state: "failed", error: "iframe_no_hello" });
    relay.stop();
  });

  it("is cancelled by hello", async () => {
    const { relay, callsTo } = await started();
    relay.handle(fromWeb("hello", {}));
    await vi.advanceTimersByTimeAsync(20000);
    expect(callsTo("report_ui_ready").some((call) => call.arguments.status === "failed")).toBe(false);
    relay.stop();
  });
});

describe("state events", () => {
  it("batches into sync_ui_state and debounces updateModelContext", async () => {
    const { relay, app, callsTo } = await started();
    relay.handle(fromWeb("hello", {}));
    relay.handle(fromWeb("state:event", { kind: "fetch", summary: "fetch orders 1", ts: 10 }));
    await vi.advanceTimersByTimeAsync(300);
    relay.handle(fromWeb("state:event", { kind: "calc", summary: "calc revenue 5" }));
    expect(callsTo("sync_ui_state")).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(200);
    const sync = callsTo("sync_ui_state");
    expect(sync).toHaveLength(1);
    const args = sync[0]!.arguments as { viewId: string; snapshot: Record<string, unknown>; events: unknown[] };
    expect(args.viewId).toBe(VIEW_ID);
    expect(args.events).toHaveLength(2);
    expect(args.events[0]).toMatchObject({ kind: "fetch", summary: "fetch orders 1", ts: 10 });
    expect(args.snapshot).toEqual({ applied_filters: { region: "emea" }, draft_filters: { region: "emea" }, fetch: "fetch orders 1", calc: "calc revenue 5" });

    expect(app.updateModelContext).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(599);
    expect(app.updateModelContext).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(app.updateModelContext).toHaveBeenCalledTimes(1);
    const context = app.updateModelContext.mock.calls[0]![0];
    expect(context.content![0]!.text).toContain("fetch orders 1");
    expect(new TextEncoder().encode(context.content![0]!.text).length).toBeLessThanOrEqual(1500);
    expect(context.structuredContent).toEqual(args.snapshot);
    relay.stop();
  });

  it("tracks filters the user applied in the UI and the unapplied draft", async () => {
    const { relay, callsTo } = await started();
    relay.handle(fromWeb("hello", {}));
    const sync = async (): Promise<Record<string, unknown>> => {
      await vi.advanceTimersByTimeAsync(500);
      return (callsTo("sync_ui_state").at(-1)!.arguments as { snapshot: Record<string, unknown> }).snapshot;
    };

    relay.handle(fromWeb("state:event", { kind: "action", summary: 'action {"action":"filters_draft","draft":{"region":"emea","status":"paid"}}' }));
    expect(await sync()).toMatchObject({ applied_filters: { region: "emea" }, draft_filters: { region: "emea", status: "paid" } });

    relay.handle(
      fromWeb("state:event", {
        kind: "action",
        summary: 'action {"action":"filters_applied","filters":{"region":"apac","status":"paid"},"draft":{"region":"apac","status":"paid"}}',
      }),
    );
    expect(await sync()).toMatchObject({ applied_filters: { region: "apac", status: "paid" }, draft_filters: { region: "apac", status: "paid" } });

    relay.handle(fromWeb("state:event", { kind: "action", summary: 'action {"action":"filters_draft","draft":{"region":"na"}}' }));
    relay.handle(fromWeb("state:event", { kind: "action", summary: 'action {"action":"ask_claude","filters":{"region":"apac","status":"paid"}}' }));
    expect(await sync()).toMatchObject({ applied_filters: { region: "apac", status: "paid" }, draft_filters: { region: "na" } });
    relay.stop();
  });

  it("ignores filters in non-action events and malformed bodies", async () => {
    const { relay, callsTo } = await started();
    relay.handle(fromWeb("hello", {}));
    relay.handle(fromWeb("state:event", { kind: "fetch", summary: 'fetch {"filters":{"region":"na"}}' }));
    relay.handle(fromWeb("state:event", { kind: "action", summary: 'action {"filters":{"region":"mars"}' }));
    await vi.advanceTimersByTimeAsync(500);
    const snapshot = (callsTo("sync_ui_state").at(-1)!.arguments as { snapshot: Record<string, unknown> }).snapshot;
    expect(snapshot).toMatchObject({ applied_filters: { region: "emea" }, draft_filters: { region: "emea" } });
    relay.stop();
  });

  it("keeps the context text within 1500 bytes for huge summaries", async () => {
    const { relay, app } = await started();
    relay.handle(fromWeb("state:event", { kind: "fetch", summary: "é".repeat(4000) }));
    await vi.advanceTimersByTimeAsync(1000);
    const context = app.updateModelContext.mock.calls[0]![0];
    expect(new TextEncoder().encode(context.content![0]!.text).length).toBeLessThanOrEqual(1500);
    relay.stop();
  });
});

describe("command loop", () => {
  it("polls after ready, posts cmd, forwards the ack", async () => {
    let served = false;
    const { relay, callsTo, posted } = await started({
      poll_ui_commands: async () => {
        if (served) return new Promise(() => {});
        served = true;
        return structured({ status: "ok", commands: [{ id: "c1", kind: "set_filters", filters: { region: "apac" } }] });
      },
    });
    relay.handle(fromWeb("hello", {}));
    await vi.advanceTimersByTimeAsync(0);
    expect(callsTo("poll_ui_commands")).toHaveLength(0);

    relay.handle(fromWeb("ready", { stage: "data_ready" }));
    await vi.advanceTimersByTimeAsync(0);
    expect(callsTo("poll_ui_commands")[0]?.arguments).toEqual({ viewId: VIEW_ID, wait_ms: 20000 });
    const cmd = posted.find((message) => message.type === "cmd");
    expect(cmd?.payload).toEqual({ id: "c1", kind: "set_filters", filters: { region: "apac" } });

    relay.handle(fromWeb("cmd:ack", { command_id: "c1", ok: true, state: { filters: { region: "apac" } } }));
    await vi.advanceTimersByTimeAsync(0);
    expect(callsTo("ack_ui_command")[0]?.arguments).toEqual({
      viewId: VIEW_ID,
      command_id: "c1",
      ok: true,
      state: { filters: { region: "apac" } },
    });
    relay.stop();
  });

  it("syncs batched state events before forwarding an ack", async () => {
    const { relay, calls } = await started({ poll_ui_commands: () => new Promise(() => {}) });
    relay.handle(fromWeb("hello", {}));
    relay.handle(fromWeb("ready", { stage: "data_ready" }));
    await vi.advanceTimersByTimeAsync(0);
    relay.handle(fromWeb("state:event", { kind: "action", summary: "command_set_filters" }));
    relay.handle(fromWeb("cmd:ack", { command_id: "c1", ok: true, state: {} }));
    await vi.advanceTimersByTimeAsync(0);
    const order = calls.map((call) => call.name).filter((name) => name === "sync_ui_state" || name === "ack_ui_command");
    expect(order).toEqual(["sync_ui_state", "ack_ui_command"]);
    relay.stop();
  });

  it("backs off 2 s after a poll error and stops on stop()", async () => {
    let attempts = 0;
    const { relay, callsTo } = await started({
      poll_ui_commands: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("network");
        return structured({ status: "ok", commands: [] });
      },
    });
    relay.handle(fromWeb("ready", { stage: "data_ready" }));
    await vi.advanceTimersByTimeAsync(0);
    expect(callsTo("poll_ui_commands")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1999);
    expect(callsTo("poll_ui_commands")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(callsTo("poll_ui_commands").length).toBeGreaterThanOrEqual(2);

    relay.stop();
    const polls = callsTo("poll_ui_commands").length;
    await vi.advanceTimersByTimeAsync(10000);
    expect(callsTo("poll_ui_commands")).toHaveLength(polls);
  });
});

describe("host relays", () => {
  it("forwards ui:prompt to sendMessage", async () => {
    const { relay, app } = await started();
    relay.handle(fromWeb("ui:prompt", { text: "explain the dip" }));
    await vi.advanceTimersByTimeAsync(0);
    expect(app.sendMessage).toHaveBeenCalledWith({ role: "user", content: [{ type: "text", text: "explain the dip" }] });
    relay.stop();
  });

  it("round-trips ui:tool into tool:result with the request id", async () => {
    const { relay, posted, app } = await started({
      query_sales_data: () => structured({ status: "ok", total: 3 }),
    });
    relay.handle(fromWeb("ui:tool", { name: "query_sales_data", args: { view: "raw" } }, "req-1"));
    await vi.advanceTimersByTimeAsync(0);
    expect(app.callServerTool).toHaveBeenCalledWith({ name: "query_sales_data", arguments: { view: "raw" } });
    const result = posted.find((message) => message.type === "tool:result");
    expect(result).toMatchObject({ id: "req-1", payload: { name: "query_sales_data", ok: true, result: { total: 3 } } });
    relay.stop();
  });

  it("reports tool failures and refuses app-only tools", async () => {
    const { relay, posted, callsTo } = await started({
      save_snapshot: () => {
        throw new Error("boom");
      },
    });
    relay.handle(fromWeb("ui:tool", { name: "save_snapshot", args: {} }, "a"));
    relay.handle(fromWeb("ui:tool", { name: "mint_ui_token", args: {} }, "b"));
    await vi.advanceTimersByTimeAsync(0);
    const results = posted.filter((message) => message.type === "tool:result");
    expect(results.find((message) => message.id === "a")?.payload).toMatchObject({ ok: false, error: "boom" });
    expect(results.find((message) => message.id === "b")?.payload).toMatchObject({ ok: false, error: "tool_not_allowed" });
    expect(callsTo("mint_ui_token")).toHaveLength(0);
    relay.stop();
  });

  it("opens http(s) links only", async () => {
    const { relay, app } = await started();
    relay.handle(fromWeb("ui:openLink", { url: "https://web.example.test/auth/link" }));
    relay.handle(fromWeb("ui:openLink", { url: "javascript:alert(1)" }));
    await vi.advanceTimersByTimeAsync(0);
    expect(app.openLink).toHaveBeenCalledTimes(1);
    expect(app.openLink).toHaveBeenCalledWith({ url: "https://web.example.test/auth/link" });
    relay.stop();
  });
});

describe("view calls", () => {
  it("waits for ready, then posts view:call and resolves on the matching id", async () => {
    const { relay, posted } = createRelay();
    relay.setToolInput({});
    await relay.start();
    const pending = relay.viewCall("view_navigate", { tab: "orders" });
    await vi.advanceTimersByTimeAsync(2000);
    expect(posted.some((message) => message.type === "view:call")).toBe(false);
    relay.handle(fromWeb("hello", {}));
    relay.handle(fromWeb("ready", { stage: "data_ready" }));
    await vi.advanceTimersByTimeAsync(0);
    const call = posted.find((message) => message.type === "view:call");
    expect(call?.id).toBeTruthy();
    relay.handle(fromWeb("view:result", { ok: true, result: { route: "/orders" } }, "other-id"));
    relay.handle(fromWeb("view:result", { ok: true, result: { route: "/orders" } }, call?.id));
    await expect(pending).resolves.toEqual({ ok: true, result: { route: "/orders" }, error: undefined });
    relay.stop();
  });

  it("keeps the last 20 state events", async () => {
    const { relay } = await readyRelay();
    for (let index = 0; index < 25; index += 1) {
      relay.handle(fromWeb("state:event", { kind: "action", summary: `event ${index}`, ts: index }));
    }
    const events = relay.recentEvents();
    expect(events).toHaveLength(20);
    expect(events[0]?.summary).toBe("event 5");
    expect(events.at(-1)?.summary).toBe("event 24");
    relay.stop();
  });

  it("adopts filters from a successful view_set_filters and schedules model context", async () => {
    const { relay, app, posted } = await readyRelay();
    const pending = relay.viewCall("view_set_filters", { region: "emea", apply: true });
    await vi.advanceTimersByTimeAsync(0);
    const call = posted.filter((message) => message.type === "view:call").at(-1);
    relay.handle(fromWeb("view:result", { ok: true, result: { filters: { region: "emea" } } }, call?.id));
    await pending;
    await vi.advanceTimersByTimeAsync(800);
    expect(app.updateModelContext).toHaveBeenCalledTimes(1);
    expect(app.updateModelContext.mock.calls[0]?.[0]?.structuredContent).toMatchObject({ applied_filters: { region: "emea" }, draft_filters: { region: "emea" } });
    relay.stop();
  });

  it("settles pending calls on stop", async () => {
    const { relay } = await readyRelay();
    const pending = relay.viewCall("view_get_state", { detail: "summary" });
    await vi.advanceTimersByTimeAsync(0);
    relay.stop();
    await expect(pending).resolves.toMatchObject({ ok: false, error: "stopped" });
  });
});

describe("ui:attach", () => {
  const payload = { id: "up-1", name: "pixel.png", mime: "image/png", note: "I uploaded pixel.png", image: { mimeType: "image/png", data: "AAAA" } };

  it("sends the composer message through sendMessage", async () => {
    const { relay, app } = createRelay({}, {}, { message: { text: {}, image: {} } });
    relay.handle(fromWeb("ui:attach", payload));
    await vi.advanceTimersByTimeAsync(0);
    expect(app.sendMessage).toHaveBeenCalledTimes(1);
    expect(app.sendMessage.mock.calls[0]?.[0]?.content.map((block) => block.type)).toEqual(["text", "image"]);
    relay.stop();
  });
});
