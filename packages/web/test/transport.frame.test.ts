// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeEnvelope, type BridgeEnvelope } from "@poc/shared/browser";
import { createFrameTransport } from "../src/transport/frame";
import { createInlineChannel, type InlineBridge } from "../src/transport/inline";
import { createBridgeTransport } from "../src/transport/frame";
import { detectMode } from "../src/transport";

const SHELL = "https://shell.example";
const WEB = "https://web.example";

function fakeParent() {
  const posted: Array<{ data: BridgeEnvelope; origin: string }> = [];
  const postMessage = (data: BridgeEnvelope, origin: string): void => {
    posted.push({ data, origin });
  };
  const target = { postMessage } as unknown as Pick<Window, "postMessage">;
  return { posted, target };
}

function deliver(envelope: BridgeEnvelope, origin = SHELL) {
  window.dispatchEvent(new MessageEvent("message", { data: envelope, origin }));
}

async function setup() {
  const { createPostMessageChannel, createBridgeTransport: create } = await import("../src/transport/frame");
  const parent = fakeParent();
  const transport = create(createPostMessageChannel(SHELL, window, parent.target), { mode: "iframe", webUrl: WEB });
  return { ...parent, transport };
}

const types = (posted: Array<{ data: BridgeEnvelope }>) => posted.map((entry) => entry.data.type);

describe("frame transport", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("hello -> init -> token handshake", async () => {
    const { posted, transport } = await setup();
    expect(types(posted)).toEqual(["hello"]);
    expect(posted[0]?.origin).toBe(SHELL);
    deliver(makeEnvelope("init", { viewId: "v1", filters: { region: "na" }, mode: "iframe" }));
    await expect(transport.init()).resolves.toEqual({ viewId: "v1", filters: { region: "na" } });
    const tokenPromise = transport.getToken();
    expect(types(posted)).toContain("token:request");
    const exp = Date.now() / 1000 + 300;
    deliver(makeEnvelope("token", { jwt: "jwt-1", exp }));
    await expect(tokenPromise).resolves.toBe("jwt-1");
    await expect(transport.getToken()).resolves.toBe("jwt-1");
    transport.close();
  });

  it("refreshes 60 s before exp via token:request", async () => {
    const { posted, transport } = await setup();
    deliver(makeEnvelope("token", { jwt: "a", exp: Date.now() / 1000 + 300 }));
    const before = types(posted).filter((type) => type === "token:request").length;
    await vi.advanceTimersByTimeAsync(239_000);
    expect(types(posted).filter((type) => type === "token:request").length).toBe(before);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(types(posted).filter((type) => type === "token:request").length).toBe(before + 1);
    transport.close();
  });

  it("ignores messages from a foreign origin", async () => {
    const { transport } = await setup();
    deliver(makeEnvelope("init", { viewId: "evil", filters: {}, mode: "iframe" }), "https://evil.example");
    const settled = vi.fn();
    void transport.init().then(settled);
    await vi.advanceTimersByTimeAsync(100);
    expect(settled).not.toHaveBeenCalled();
    deliver(makeEnvelope("init", { viewId: "good", filters: {}, mode: "iframe" }));
    await expect(transport.init()).resolves.toMatchObject({ viewId: "good" });
    transport.close();
  });

  it("callTool round trip, matches by id, rejects on error and timeout", async () => {
    const { posted, transport } = await setup();
    const call = transport.callTool("get_stats", { metric: "revenue" });
    const sent = posted.find((entry) => entry.data.type === "ui:tool")!.data;
    expect(sent.id).toBeTruthy();
    deliver(makeEnvelope("tool:result", { name: "get_stats", ok: true, result: { total: 1 } }, "other-id"));
    deliver(makeEnvelope("tool:result", { name: "get_stats", ok: true, result: { total: 42 } }, sent.id));
    await expect(call).resolves.toEqual({ total: 42 });

    const failing = transport.callTool("x", {});
    const failingId = posted.filter((entry) => entry.data.type === "ui:tool")[1]!.data.id;
    deliver(makeEnvelope("tool:result", { name: "x", ok: false, error: "nope" }, failingId));
    await expect(failing).rejects.toThrow("nope");

    const slow = transport.callTool("slow", {});
    const assertion = expect(slow).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(30_001);
    await assertion;
    transport.close();
  });

  it("acks commands with ok and state, and ack failure when handler throws", async () => {
    const { posted, transport } = await setup();
    transport.onCommand(async (cmd) => ({ ok: true, state: { filters: cmd.filters ?? {} } }));
    deliver(makeEnvelope("cmd", { id: "c1", kind: "set_filters", filters: { region: "emea" } }));
    await vi.advanceTimersByTimeAsync(0);
    const ack = posted.find((entry) => entry.data.type === "cmd:ack")!.data;
    expect(ack.payload).toEqual({ command_id: "c1", ok: true, state: { filters: { region: "emea" } } });

    transport.onCommand(async () => {
      throw new Error("boom");
    });
    deliver(makeEnvelope("cmd", { id: "c2", kind: "apply" }));
    await vi.advanceTimersByTimeAsync(0);
    const acks = posted.filter((entry) => entry.data.type === "cmd:ack");
    expect(acks[1]?.data.payload).toEqual({ command_id: "c2", ok: false, state: { error: "boom" } });
    transport.close();
  });

  it("answers view:call through the handler with view:result", async () => {
    const { posted, transport } = await setup();
    transport.onViewCall(async (tool, args) => {
      if (tool !== "view_navigate") throw new Error(`unknown view tool: ${tool}`);
      return { route: `/${String(args.tab)}` };
    });
    deliver(makeEnvelope("view:call", { tool: "view_navigate", args: { tab: "orders" } }, "v1"));
    deliver(makeEnvelope("view:call", { tool: "view_bogus", args: {} }, "v2"));
    await vi.advanceTimersByTimeAsync(0);
    const results = posted.filter((entry) => entry.data.type === "view:result").map((entry) => entry.data);
    expect(results[0]).toMatchObject({ id: "v1", payload: { ok: true, result: { route: "/orders" } } });
    expect(results[1]).toMatchObject({ id: "v2", payload: { ok: false, error: "unknown view tool: view_bogus" } });
    transport.close();
  });

  it("queues view:call until a handler is set", async () => {
    const { posted, transport } = await setup();
    deliver(makeEnvelope("view:call", { tool: "view_get_state", args: { detail: "summary" } }, "v9"));
    await vi.advanceTimersByTimeAsync(0);
    expect(types(posted)).not.toContain("view:result");
    transport.onViewCall(async () => ({ route: "/" }));
    await vi.advanceTimersByTimeAsync(0);
    const result = posted.find((entry) => entry.data.type === "view:result")!.data;
    expect(result).toMatchObject({ id: "v9", payload: { ok: true, result: { route: "/" } } });
    transport.close();
  });

  it("relays emit, ready, failed, prompt, openLink", async () => {
    const { posted, transport } = await setup();
    transport.emit({ kind: "fetch", summary: "orders" });
    transport.ready("authed");
    transport.failed("data_ready", "bad");
    transport.prompt("hi");
    transport.openLink("https://x.example");
    expect(types(posted)).toEqual(["hello", "state:event", "ready", "failed", "ui:prompt", "ui:openLink"]);
    transport.close();
  });

  it("relays ui:attach with the payload unchanged", async () => {
    const { posted, transport } = await setup();
    const payload = { id: "up-1", name: "a.csv", mime: "text/csv", note: "I uploaded a.csv", excerpt: "a,b" };
    transport.attach(payload);
    const sent = posted.find((entry) => entry.data.type === "ui:attach");
    expect(sent?.data.payload).toEqual(payload);
    transport.close();
  });

  it("link login fallback after 10 s without token", async () => {
    const parent = fakeParent();
    const { createPostMessageChannel } = await import("../src/transport/frame");
    let polls = 0;
    const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (init?.method === "POST") return Response.json({ code: "abc" });
      polls += 1;
      expect(target).toBe(`${WEB}/api/auth/link/abc`);
      return Response.json(polls < 3 ? { status: "pending" } : { status: "ok", token: "link-jwt", exp: Date.now() / 1000 + 300 });
    });
    const transport = createBridgeTransport(createPostMessageChannel(SHELL, window, parent.target), {
      mode: "iframe",
      webUrl: WEB,
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    const tokenPromise = transport.getToken();
    await vi.advanceTimersByTimeAsync(9_000);
    expect(fetchFn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_500);
    const link = parent.posted.find((entry) => entry.data.type === "ui:openLink")!.data;
    expect(link.payload).toEqual({ url: `${WEB}/auth/link?code=abc` });
    await vi.advanceTimersByTimeAsync(6_000);
    await expect(tokenPromise).resolves.toBe("link-jwt");
    transport.close();
  });

  it("inline channel works over an in-process bridge", async () => {
    const outbound: BridgeEnvelope[] = [];
    let listener: ((data: unknown) => void) | undefined;
    const bridge: InlineBridge = {
      post: (envelope) => outbound.push(envelope),
      subscribe: (callback) => {
        listener = callback;
      },
    };
    const transport = createBridgeTransport(createInlineChannel(bridge), { mode: "inline", webUrl: WEB });
    expect(transport.mode).toBe("inline");
    expect(outbound[0]?.type).toBe("hello");
    listener?.("garbage");
    listener?.(makeEnvelope("init", { viewId: "i1", filters: {}, mode: "inline" }));
    await expect(transport.init()).resolves.toMatchObject({ viewId: "i1" });
    transport.close();
  });

  it("detects mode", () => {
    expect(detectMode(window)).toBe("standalone");
    expect(detectMode({ location: { search: "?mode=inline" }, parent: window } as unknown as Window)).toBe("inline");
    expect(detectMode({ location: { search: "" }, parent: {} } as unknown as Window)).toBe("iframe");
    expect(typeof createFrameTransport).toBe("function");
  });
});
