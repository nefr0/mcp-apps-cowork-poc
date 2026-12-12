// Smoke test for the test host: in-process fake MCP server + Playwright chromium.
// Run: npx tsx e2e/host/smoke.ts
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { McpServer } from "@modelcontextprotocol/server";
import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import { RESOURCE_MIME_TYPE, registerAppResource, registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { startTestHost } from "./index";
import type { HostApi } from "./index";

const ACCESS_TOKEN = "smoke-access-token";
const RESOURCE_URI = "ui://smoke/app.html";

const APP_SOURCE = `
import { App } from "@modelcontextprotocol/ext-apps";
const app = new App({ name: "smoke-app", version: "0.0.0" }, {});
app.ontoolinput = async (input) => {
  const echoed = await app.callServerTool({ name: "echo_server", arguments: { text: String(input.arguments?.label ?? "") } });
  const text = echoed.content?.[0]?.type === "text" ? echoed.content[0].text : "";
  await app.updateModelContext({ content: [{ type: "text", text: "app saw " + text }] });
  await app.sendMessage({ role: "user", content: [{ type: "text", text: "hello from app" }] });
  await app.openLink({ url: "https://example.com/smoke" });
  document.body.dataset.done = "true";
};
await app.connect();
`;

async function bundleAppHtml(): Promise<string> {
  const output = await build({
    stdin: { contents: APP_SOURCE, resolveDir: fileURLToPath(new URL(".", import.meta.url)), loader: "ts" },
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: "es2022",
    logLevel: "silent",
  });
  const code = output.outputFiles[0]?.text ?? "";
  return `<!doctype html><html><body><p>smoke app</p><script type="module">${code.replaceAll("</script", "<\\/script")}</script></body></html>`;
}

function buildMcpServer(appHtml: string): McpServer {
  const server = new McpServer({ name: "smoke-server", version: "0.0.0" });
  registerAppTool(
    server,
    "open_smoke",
    {
      description: "Open the smoke app",
      inputSchema: { label: z.string() },
      _meta: { ui: { resourceUri: RESOURCE_URI } },
    },
    async ({ label }) => ({ content: [{ type: "text", text: `opened ${label}` }] }),
  );
  registerAppTool(
    server,
    "echo_server",
    {
      description: "Echo text (app-callable)",
      inputSchema: { text: z.string() },
      _meta: { ui: { visibility: ["app"] } },
    },
    async ({ text }) => ({ content: [{ type: "text", text: `echo:${text}` }] }),
  );
  registerAppResource(server, "smoke app", RESOURCE_URI, { mimeType: RESOURCE_MIME_TYPE }, async () => ({
    contents: [
      {
        uri: RESOURCE_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: appHtml,
        _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } },
      },
    ],
  }));
  return server;
}

async function startFakeMcp(appHtml: string): Promise<{ url: string; close(): Promise<void> }> {
  const seenAuth: string[] = [];
  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    seenAuth.push(req.headers.authorization ?? "");
    if (req.headers.authorization !== `Bearer ${ACCESS_TOKEN}`) {
      res.writeHead(401).end();
      return;
    }
    const server = buildMcpServer(appHtml);
    const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await server.connect(transport);
    res.on("close", () => void server.close());
    await transport.handleRequest(req, res);
  };
  const httpServer = createServer((req, res) => void handle(req, res));
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const { port } = httpServer.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    close: () => {
      httpServer.closeAllConnections();
      return new Promise((resolve) => httpServer.close(() => resolve()));
    },
  };
}

async function main(): Promise<void> {
  const fakeMcp = await startFakeMcp(await bundleAppHtml());
  const host = await startTestHost({ mcpUrl: fakeMcp.url, accessToken: ACCESS_TOKEN });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (error) => console.error("pageerror:", error.message));
    await page.goto(host.url);
    await page.waitForSelector("body[data-host-ready=true]");

    const openResult = await page.evaluate(() => (window as unknown as { hostApi: HostApi }).hostApi.openApp("open_smoke", { label: "one" }));
    assert.deepEqual(openResult, { content: [{ type: "text", text: "opened one" }] });

    const frame = page.frameLocator("iframe[data-testid=app-frame]");
    await frame.locator("body[data-done=true]").waitFor({ timeout: 10_000 });

    const snapshot = await page.evaluate(() => {
      const api = (window as unknown as { hostApi: HostApi }).hostApi;
      return { context: api.modelContext(), calls: api.toolCallsFromApp(), messages: api.messages(), links: api.openedLinks() };
    });
    assert.deepEqual(snapshot.context, { content: [{ type: "text", text: "app saw echo:one" }] });
    assert.deepEqual(snapshot.calls, [{ name: "echo_server", arguments: { text: "one" } }]);
    assert.equal(snapshot.messages.length, 1);
    assert.deepEqual(snapshot.links, ["https://example.com/smoke"]);

    const frameOrigin = await page.locator("iframe[data-testid=app-frame]").evaluate((node) => new URL((node as HTMLIFrameElement).src).origin);
    assert.notEqual(frameOrigin, new URL(host.url).origin);

    const modelCall = await page.evaluate(() => (window as unknown as { hostApi: HostApi }).hostApi.callTool("echo_server", { text: "model" }));
    assert.deepEqual(modelCall, { content: [{ type: "text", text: "echo:model" }] });

    const blocked = await page.evaluate(async () => {
      const response = await fetch("/host/stage", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ html: "<p>x</p>", csp: { frameDomains: ["https://example.com"] }, blockFrames: true }),
      });
      return ((await response.json()) as { csp: string }).csp;
    });
    assert.match(blocked, /frame-src 'none'/);

    console.log("smoke ok: modelContext set, app tool call proxied, separate origin, model call, blockFrames CSP");
  } finally {
    await browser.close();
    await host.close();
    await fakeMcp.close();
  }
}

await main();
