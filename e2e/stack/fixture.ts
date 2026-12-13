import { createServer } from "node:net";
import { type Frame, type Page, test as base } from "@playwright/test";
import { startTestHost } from "../host/index.js";
import { getAccessToken } from "./token.js";
import { MCP_URL, WEB_URL } from "./urls.js";

export interface ToolResult {
  isError?: boolean;
  content?: unknown;
  structuredContent?: Record<string, unknown>;
}

export interface OpenOptions {
  blockFrames?: boolean;
}

/** Shape of `window.hostApi` exposed by the test host page (T09a). */
export interface HostApi {
  openApp(toolName: string, args: Record<string, unknown>, opts?: OpenOptions): Promise<ToolResult>;
  callTool(name: string, args: Record<string, unknown>): Promise<ToolResult>;
  listViewTools(): Promise<Array<{ name: string }>>;
  callViewTool(name: string, args: Record<string, unknown>): Promise<ToolResult>;
  modelContext(): Promise<unknown>;
  messages(): Promise<unknown[]>;
  openedLinks(): Promise<string[]>;
  toolCallsFromApp(): Promise<unknown[]>;
}

/** Typed proxy over `window.hostApi`; every call runs inside the host page. */
export interface Host {
  openApp: HostApi["openApp"];
  callTool: HostApi["callTool"];
  listViewTools: HostApi["listViewTools"];
  callViewTool: HostApi["callViewTool"];
  modelContext: HostApi["modelContext"];
  messages: HostApi["messages"];
  openedLinks: HostApi["openedLinks"];
  toolCallsFromApp: HostApi["toolCallsFromApp"];
  page: Page;
}

interface Fixtures {
  host: Host;
}

let cachedToken: Promise<string> | undefined;

function accessToken(): Promise<string> {
  cachedToken ??= getAccessToken();
  return cachedToken;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function bindHost(page: Page): Host {
  const call = <Result>(method: keyof HostApi, ...args: unknown[]): Promise<Result> =>
    page.evaluate(
      ([name, rest]) => {
        const api = (window as unknown as { hostApi: Record<string, (...input: unknown[]) => Promise<unknown>> }).hostApi;
        return api[name as string]!(...(rest as unknown[]));
      },
      [method, args] as const,
    ) as Promise<Result>;
  return {
    page,
    openApp: (toolName, args, opts) => call("openApp", toolName, args, opts),
    callTool: (name, args) => call("callTool", name, args),
    listViewTools: () => call("listViewTools"),
    callViewTool: (name, args) => call("callViewTool", name, args),
    modelContext: () => call("modelContext"),
    messages: () => call("messages"),
    openedLinks: () => call("openedLinks"),
    toolCallsFromApp: () => call("toolCallsFromApp"),
  };
}

export const test = base.extend<Fixtures>({
  host: async ({ page }, use) => {
    const testHost = await startTestHost({
      mcpUrl: MCP_URL,
      accessToken: await accessToken(),
      port: await freePort(),
    });
    try {
      await page.goto(testHost.url);
      await use(bindHost(page));
    } finally {
      // Unload the apps first: their shell long-polls the host, and a closed host would
      // surface "Failed to fetch" in the status strip (visible in recordings).
      await page.goto("about:blank");
      await testHost.close();
    }
  },
});

export { expect } from "@playwright/test";

/** The website iframe nested inside the shell iframe. */
export async function websiteFrame(page: Page, timeoutMs = 15_000): Promise<Frame> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = page.frames().find((frame) => frame.url().startsWith(WEB_URL));
    if (found) return found;
    await page.waitForTimeout(200);
  }
  throw new Error(`no frame with url under ${WEB_URL}`);
}

/** All string leaves of a JSON value, joined. Used to size model context text. */
export function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(textOf).join("\n");
  if (value && typeof value === "object") return Object.values(value).map(textOf).join("\n");
  return "";
}

export function structured(result: ToolResult): Record<string, unknown> {
  if (!result.structuredContent) throw new Error(`no structuredContent in ${JSON.stringify(result)}`);
  return result.structuredContent;
}
