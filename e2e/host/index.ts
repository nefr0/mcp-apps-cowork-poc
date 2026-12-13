import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { RequestMethod } from "@modelcontextprotocol/client";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { buildAppCsp } from "./csp";
import type { ProxyRequest, StageRequest, StageResponse } from "./types";

export type { HostApi, OpenAppOptions, AppToolCall } from "./types";

export interface TestHostOptions {
  mcpUrl: string;
  accessToken: string;
  /** Host page port; 0 or unset picks a free port. */
  port?: number;
  /** Port for the separate app-content origin; 0 or unset picks a free port. */
  uiPort?: number;
}

export interface TestHost {
  /** Host page URL (http://localhost:<port>/). */
  url: string;
  /** Origin app iframes are served from (http://127.0.0.1:<uiPort>). */
  uiOrigin: string;
  close(): Promise<void>;
}

type Handler = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void>;

interface StagedApp {
  html: string;
  csp: string;
}

const HOST_PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><title>MCP Apps test host</title></head>
<body><h1>MCP Apps test host</h1><div id="apps"></div><script type="module" src="/host.js"></script></body></html>`;

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJson<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as T;
}

function listen(server: Server, port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve((server.address() as AddressInfo).port));
  });
}

function closeServer(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise((resolve) => server.close(() => resolve()));
}

async function bundleBrowserScript(): Promise<string> {
  const entry = fileURLToPath(new URL("./browser.ts", import.meta.url));
  const output = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: "es2022",
    logLevel: "silent",
  });
  const file = output.outputFiles[0];
  if (!file) throw new Error("esbuild produced no output for host browser script");
  return file.text;
}

async function connectClient(mcpUrl: string, accessToken: string): Promise<Client> {
  const client = new Client(
    { name: "e2e-test-host", version: "0.0.0" },
    { capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [RESOURCE_MIME_TYPE] } } } },
  );
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  await client.connect(transport);
  return client;
}

function createRoutes(client: Client, hostScript: string, stage: (request: StageRequest) => StageResponse) {
  const routes = new Map<string, Handler>();
  routes.set("GET /", async (_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(HOST_PAGE);
  });
  routes.set("GET /host.js", async (_req, res) => {
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
    res.end(hostScript);
  });
  routes.set("GET /host/tools", async (_req, res) => sendJson(res, 200, await client.listTools()));
  routes.set("POST /host/call-tool", async (req, res) => {
    const body = await readJson<{ name: string; args?: Record<string, unknown> }>(req);
    sendJson(res, 200, await client.callTool({ name: body.name, arguments: body.args ?? {} }));
  });
  routes.set("GET /host/resource", async (_req, res, url) => {
    const uri = url.searchParams.get("uri");
    if (!uri) return sendJson(res, 400, { error: "uri query parameter required" });
    sendJson(res, 200, await client.readResource({ uri }));
  });
  routes.set("POST /host/proxy", async (req, res) => {
    const body = await readJson<ProxyRequest>(req);
    const result = await client.request({ method: body.method as RequestMethod, params: body.params });
    sendJson(res, 200, result);
  });
  routes.set("POST /host/stage", async (req, res) => sendJson(res, 200, stage(await readJson<StageRequest>(req))));
  return routes;
}

function createHandler(routes: Map<string, Handler>) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const handler = routes.get(`${req.method} ${url.pathname}`);
    if (!handler) return sendJson(res, 404, { error: "not found" });
    handler(req, res, url).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      if (!res.headersSent) sendJson(res, 502, { error: message });
      else res.end();
    });
  };
}

function createUiServer(staged: Map<string, StagedApp>): Server {
  return createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const app = url.pathname === "/ui" ? staged.get(url.searchParams.get("id") ?? "") : undefined;
    if (!app) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("not found");
      return;
    }
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": app.csp,
      "cache-control": "no-store",
    });
    res.end(app.html);
  });
}

/**
 * Starts a Claude-like MCP Apps host: node-side MCP client (Bearer token) plus a browser page
 * exposing window.hostApi. App HTML is served from a second origin with the resource CSP applied.
 */
export async function startTestHost(options: TestHostOptions): Promise<TestHost> {
  const [client, hostScript] = await Promise.all([
    connectClient(options.mcpUrl, options.accessToken),
    bundleBrowserScript(),
  ]);

  const staged = new Map<string, StagedApp>();
  const uiServer = createUiServer(staged);
  const uiPort = await listen(uiServer, options.uiPort ?? 0, "127.0.0.1");
  const uiOrigin = `http://127.0.0.1:${uiPort}`;
  let nextId = 0;
  const stage = (request: StageRequest): StageResponse => {
    nextId += 1;
    const appId = String(nextId);
    const csp = buildAppCsp(request.csp, request.blockFrames);
    staged.set(appId, { html: request.html, csp });
    return { url: `${uiOrigin}/ui?id=${appId}`, csp };
  };

  const hostServer = createServer(createHandler(createRoutes(client, hostScript, stage)));
  const hostPort = await listen(hostServer, options.port ?? 0, "localhost");

  return {
    url: `http://localhost:${hostPort}/`,
    uiOrigin,
    async close() {
      await Promise.all([closeServer(hostServer), closeServer(uiServer)]);
      await client.close();
    },
  };
}
