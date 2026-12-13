import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VIEW_TOOL_NAMES } from "@poc/shared/browser";
import { registerViewTools } from "../src/view-tools";
import { createToolRegistry, fromWeb, readyRelay } from "./fixtures";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

async function setup(mode: string | undefined = "inline") {
  const harness = await readyRelay();
  const registry = createToolRegistry();
  registerViewTools(registry.app, harness.relay, { mode });
  const lastCall = () => harness.posted.filter((message) => message.type === "view:call").at(-1);
  const call = (name: string, args: Record<string, unknown>) => registry.tools.get(name)!.callback(args) as Promise<{
    isError?: boolean;
    content: Array<{ text: string }>;
    structuredContent?: Record<string, unknown>;
  }>;
  return { ...harness, ...registry, lastCall, call };
}

describe("registerViewTools", () => {
  it("lists the four view tools with live-UI descriptions", async () => {
    const { tools } = await setup();
    expect([...tools.keys()]).toEqual([...VIEW_TOOL_NAMES]);
    for (const tool of tools.values()) expect(tool.config.description).toContain("live sales console on screen");
    expect(tools.get("view_set_filters")?.config.description).toContain("prefer it over the server tool set_ui_filters");
    expect(tools.get("view_get_state")?.config.description).toContain("on screen now");
  });

  it("resolves on view:result with parseable JSON text and structuredContent", async () => {
    const { call, lastCall, relay } = await setup();
    const pending = call("view_navigate", { tab: "orders" });
    await vi.advanceTimersByTimeAsync(0);
    const posted = lastCall();
    expect(posted?.payload).toEqual({ tool: "view_navigate", args: { tab: "orders" } });
    relay.handle(fromWeb("view:result", { ok: true, result: { route: "/orders" } }, posted?.id));
    const result = await pending;
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0]!.text)).toEqual({ route: "/orders" });
    expect(result.structuredContent).toEqual({ route: "/orders" });
    relay.stop();
  });

  it("adds display_mode and recent_events to view_get_state", async () => {
    const { call, lastCall, relay } = await setup("fullscreen");
    relay.handle(fromWeb("state:event", { kind: "fetch", summary: "fetch orders 1", ts: 5 }));
    const pending = call("view_get_state", { detail: "summary" });
    await vi.advanceTimersByTimeAsync(0);
    relay.handle(fromWeb("view:result", { ok: true, result: { route: "/orders" } }, lastCall()?.id));
    const parsed = JSON.parse((await pending).content[0]!.text);
    expect(parsed).toMatchObject({
      route: "/orders",
      display_mode: "fullscreen",
      recent_events: [{ kind: "fetch", summary: "fetch orders 1", ts: 5 }],
    });
    relay.stop();
  });

  it("returns isError with a note on timeout", async () => {
    const { call, relay } = await setup();
    const pending = call("view_click_action", { action: "server_recalc" });
    await vi.advanceTimersByTimeAsync(30_000);
    const result = await pending;
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0]!.text)).toEqual({ error: "timeout", note: "action may have happened" });
    relay.stop();
  });

  it("returns the website error as isError", async () => {
    const { call, lastCall, relay } = await setup();
    const pending = call("view_navigate", { tab: "orders" });
    await vi.advanceTimersByTimeAsync(0);
    relay.handle(fromWeb("view:result", { ok: false, error: "boom" }, lastCall()?.id));
    const result = await pending;
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0]!.text)).toEqual({ error: "boom" });
    relay.stop();
  });

  it("returns view_not_ready after 10 s when the website never became ready", async () => {
    const { createRelay } = await import("./fixtures");
    const harness = createRelay();
    const registry = createToolRegistry();
    registerViewTools(registry.app, harness.relay, { mode: undefined });
    const pending = registry.tools.get("view_get_state")!.callback({ detail: "summary" }) as Promise<{
      isError?: boolean;
      content: Array<{ text: string }>;
    }>;
    await vi.advanceTimersByTimeAsync(9_999);
    expect(harness.posted).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    const result = await pending;
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0]!.text)).toEqual({ error: "view_not_ready" });
    expect(harness.posted).toHaveLength(0);
  });
});
