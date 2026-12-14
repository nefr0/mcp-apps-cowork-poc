import { vi } from "vitest";
import { makeEnvelope, type BridgeEnvelope, type BridgeMessage, type BridgePayload, type BridgeType } from "@poc/shared/browser";
import { BridgeRelay, type AppPort, type HostCaps, type RelayOptions, type ShellStatus, type ToolResult } from "../src/bridge-relay";

export const VIEW_ID = "view-1";

export type ToolCall = { name: string; arguments: Record<string, unknown> };
export type ToolHandler = (args: Record<string, unknown>) => ToolResult | Promise<ToolResult>;

export function structured(data: Record<string, unknown>): ToolResult {
  return { structuredContent: data, content: [{ type: "text", text: JSON.stringify(data) }] };
}

export function createFakeApp(handlers: Record<string, ToolHandler> = {}, hostCaps?: HostCaps) {
  const calls: ToolCall[] = [];
  const app = {
    callServerTool: vi.fn(async (params: { name: string; arguments?: Record<string, unknown> }) => {
      const args = params.arguments ?? {};
      calls.push({ name: params.name, arguments: args });
      const handler = handlers[params.name];
      return handler ? handler(args) : structured({ status: "ok" });
    }),
    sendMessage: vi.fn(async (_params: Parameters<AppPort["sendMessage"]>[0]) => ({})),
    updateModelContext: vi.fn(async (_params: Parameters<AppPort["updateModelContext"]>[0]) => ({})),
    openLink: vi.fn(async (_params: Parameters<AppPort["openLink"]>[0]) => ({})),
    getHostCapabilities: vi.fn((): HostCaps | undefined => hostCaps),
    getHostVersion: vi.fn(() => (hostCaps ? { name: "fake-host", version: "1.0.0" } : undefined)),
  };
  const callsTo = (name: string) => calls.filter((call) => call.name === name);
  return { app: app satisfies AppPort, calls, callsTo };
}

export function createRelay(handlers: Record<string, ToolHandler> = {}, options: Partial<RelayOptions> = {}, hostCaps?: HostCaps) {
  const fake = createFakeApp(
    {
      mint_ui_token: () => structured({ status: "ok", token: "jwt-1", exp: 1234 }),
      ...handlers,
    },
    hostCaps,
  );
  const posted: BridgeEnvelope[] = [];
  const statuses: ShellStatus[] = [];
  const relay = new BridgeRelay(
    {
      app: fake.app,
      postToWeb: (message) => posted.push(message),
      now: () => Date.now(),
      onStatus: (status) => statuses.push(status),
    },
    { viewId: VIEW_ID, ...options },
  );
  return { ...fake, relay, posted, statuses };
}

/** A web-to-shell message as the origin-checked bridge would hand it to the relay. */
export function fromWeb<T extends BridgeType>(type: T, payload: BridgePayload<T>, id?: string): BridgeMessage {
  return makeEnvelope(type, payload, id) as BridgeMessage;
}

export type RegisteredView = { config: { description?: string; inputSchema?: unknown }; callback: (args: unknown) => Promise<unknown> };

/** Captures `registerTool` calls so tests can list and invoke the view tools. */
export function createToolRegistry() {
  const tools = new Map<string, RegisteredView>();
  const app = {
    registerTool: (name: string, config: RegisteredView["config"], callback: RegisteredView["callback"]) => {
      tools.set(name, { config, callback });
      return {};
    },
  };
  return { app: app as unknown as Pick<import("@modelcontextprotocol/ext-apps").App, "registerTool">, tools };
}

/** A relay whose website said hello and ready, so view calls go through. */
export async function readyRelay(handlers: Record<string, ToolHandler> = {}, options: Partial<RelayOptions> = {}) {
  const harness = createRelay(handlers, options);
  harness.relay.setToolInput({});
  await harness.relay.start();
  harness.relay.handle(fromWeb("hello", {}));
  harness.relay.handle(fromWeb("ready", { stage: "data_ready" }));
  await vi.advanceTimersByTimeAsync(0);
  return harness;
}
