import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { APP_ONLY_TOOLS, TOOL_NAMES, TOOL_VISIBILITY, loadEnv, type ToolDeps } from "@poc/shared";
import { eventLogPath } from "../src/tools/event-log.js";
import { createApiClient, registerShellResource, registerTools, type ApiClient, type ApiQuery } from "../src/tools/index.js";

vi.mock("../src/http/context.js", () => ({ subFromContext: () => "user-1" }));

const WEB_ORIGIN = "https://web.example.test";

interface ApiCall {
  path: string;
  sub: string;
  query: ApiQuery | undefined;
}

const UPLOAD_INFO = { id: "up-1", name: "sales.csv", kind: "csv", mime: "text/csv", size: 99, created_at: 5, summary: "CSV, 2 rows" };
const PIXEL_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** Mimics GET /api/uploads and /api/uploads/:id for the three modes. */
function uploadsData(path: string, query: ApiQuery | undefined): unknown {
  if (path === "/api/uploads") return [UPLOAD_INFO];
  if (path === "/api/uploads/missing") return undefined;
  const csv = { columns: ["region", "units"], rows: 2, numeric: { units: { min: 1, max: 2, mean: 1.5 } }, head: [["emea", "1"]] };
  if (query?.mode === "text") return { status: "ok", file: { ...UPLOAD_INFO, csv }, text: "region,units\nemea,1\napac,2", truncated: false };
  if (query?.mode === "image" && path === "/api/uploads/big") return { status: "too_large", file: { ...UPLOAD_INFO, kind: "image", image: { width: 9, height: 9 } }, message: "Image is 800 KB" };
  if (query?.mode === "image") return { status: "ok", file: { ...UPLOAD_INFO, kind: "image", mime: "image/png" }, image: { mimeType: "image/png", data: PIXEL_BASE64 } };
  return { status: "ok", file: { ...UPLOAD_INFO, csv } };
}

function fakeApi(calls: ApiCall[]): ApiClient {
  return {
    async get<T>(path: string, sub: string, query?: ApiQuery) {
      calls.push({ path, sub, query });
      if (path.startsWith("/api/uploads")) {
        const found = uploadsData(path, query);
        return found === undefined ? { ok: false as const, message: `API ${path} returned HTTP 404` } : { ok: true as const, data: found as T };
      }
      const data =
        path === "/api/orders"
          ? { rows: [], page: 1, page_size: 50, total: 0 }
          : path === "/api/stats"
            ? { metric: "revenue", total: 98765, count: 42, groups: [{ key: "emea", value: 4321, count: 7 }] }
            : { assets: { "/a.js": { network: 3, cached: 1 } } };
      return { ok: true as const, data: data as T };
    },
  };
}

function fakeDeps(): ToolDeps {
  const status = { status: "ready" as const, stage: "data_ready", viewId: "v1", waited_ms: 5 };
  return {
    env: loadEnv("mcp", { NODE_ENV: "test", PUBLIC_WEB_URL: WEB_ORIGIN }),
    coordinator: {
      open: vi.fn(async () => status),
      status: vi.fn(async () => status),
      reportReady: vi.fn(),
      enqueue: vi.fn(async () => ({ status: "applied" as const, state: { region: "emea" } })),
      poll: vi.fn(async () => []),
      ack: vi.fn(),
      activeViewId: vi.fn(() => "v1"),
    },
    store: {
      sync: vi.fn(),
      query: vi.fn(() => ({ status: "ok" })),
      currentFilters: vi.fn(() => ({ region: "emea" as const, category: "software" as const })),
      saveSnapshot: vi.fn(() => ({ status: "ok", id: "s1", summary: "saved" })),
    },
    issuer: {
      mintUiToken: vi.fn(async () => ({ token: "t", exp: 123 })),
      mintApiToken: vi.fn(async () => "api"),
      jwks: vi.fn(async () => ({ keys: [] })),
    },
  };
}

async function connect(deps: ToolDeps, calls: ApiCall[] = [], shellHtmlPath?: string) {
  const server = new McpServer({ name: "test", version: "0.0.0" });
  registerTools(server, deps, { api: fakeApi(calls) });
  registerShellResource(server, { webOrigin: WEB_ORIGIN, uiDomain: "abc.claudemcpcontent.com", shellHtmlPath });
  const client = new Client({ name: "test-client", version: "0.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return client;
}

function textOf(result: { content?: unknown }): string {
  return (result.content as { type: string; text: string }[]).map((part) => part.text).join("\n");
}

describe("registerTools", () => {
  it("lists all 13 tools with visibility and the open resource uri", async () => {
    const client = await connect(fakeDeps());
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const tool of tools) {
      const ui = (tool._meta as { ui: { visibility: string[]; resourceUri?: string } }).ui;
      expect(ui.visibility).toEqual([...TOOL_VISIBILITY[tool.name as (typeof TOOL_NAMES)[number]]]);
      expect(tool.outputSchema).toBeDefined();
      if (tool.name === "open_sales_console") expect(ui.resourceUri).toBe("ui://sales-console/shell.html");
      else expect(ui.resourceUri).toBeUndefined();
    }
    for (const name of APP_ONLY_TOOLS) {
      const tool = tools.find((entry) => entry.name === name);
      expect((tool?._meta as { ui: { visibility: string[] } }).ui.visibility).toEqual(["app"]);
    }
  });

  it("returns structured content and a text summary", async () => {
    const client = await connect(fakeDeps());
    const result = await client.callTool({ name: "open_sales_console", arguments: { open_id: "o1" } });
    expect(result.structuredContent).toMatchObject({ status: "ready", viewId: "v1" });
    expect(JSON.stringify(result.content)).toContain("ready");
  });

  it("puts numbers in model-facing text for get_ui_state, asset log and app-only stays tiny", async () => {
    const deps = fakeDeps();
    (deps.store.query as ReturnType<typeof vi.fn>).mockReturnValue({
      status: "ok",
      filters: { region: "emea" },
      snapshot: { rowCount: 1234 },
    });
    const client = await connect(deps);
    const state = await client.callTool({ name: "get_ui_state", arguments: { source: "both", detail: "summary" } });
    expect(textOf(state)).toContain('"rowCount":1234');
    const log = await client.callTool({ name: "get_asset_fetch_log", arguments: {} });
    expect(textOf(log)).toContain('"network":3');
    const minted = await client.callTool({ name: "mint_ui_token", arguments: { viewId: "v1" } });
    expect(textOf(minted)).toBe("Token minted.");
  });

  it("caps model text and flags truncation without cutting JSON", async () => {
    const deps = fakeDeps();
    const events = Array.from({ length: 200 }, (_, index) => ({ kind: "fetch", ts: index, summary: `event-${index}` }));
    (deps.store.query as ReturnType<typeof vi.fn>).mockReturnValue({ status: "ok", backend: events });
    const client = await connect(deps);
    const text = textOf(await client.callTool({ name: "get_ui_state", arguments: { source: "both", detail: "raw" } }));
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(4000);
    const parsed = JSON.parse(text.split("\n")[1] ?? "") as { truncated?: boolean; backend: unknown[] };
    expect(parsed.truncated).toBe(true);
    expect(parsed.backend.length).toBeLessThan(200);
  });

  it("rejects invalid input", async () => {
    const client = await connect(fakeDeps());
    const outcome = await client
      .callTool({ name: "query_sales_data", arguments: { view: "bogus" } })
      .then((result) => result.isError === true)
      .catch(() => true);
    expect(outcome).toBe(true);
  });

  it("merges store filters into query_sales_data when use_ui_filters is set", async () => {
    const calls: ApiCall[] = [];
    const client = await connect(fakeDeps(), calls);
    const result = await client.callTool({
      name: "query_sales_data",
      arguments: { view: "raw", use_ui_filters: true, filters: { category: "hardware" }, limit: 10 },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      path: "/api/orders",
      sub: "user-1",
      query: { region: "emea", category: "hardware", page_size: 10 },
    });
    expect(result.structuredContent).toMatchObject({ status: "ok", filters: { region: "emea", category: "hardware" } });
  });

  it("reads UI state and filters for the coordinator's active view only", async () => {
    const deps = fakeDeps();
    (deps.coordinator.activeViewId as ReturnType<typeof vi.fn>).mockReturnValue("active-view");
    const client = await connect(deps);
    await client.callTool({ name: "get_ui_state", arguments: { source: "both", detail: "summary" } });
    expect(deps.store.query).toHaveBeenCalledWith("user-1", expect.objectContaining({ source: "both" }), "active-view");
    await client.callTool({ name: "query_sales_data", arguments: { view: "calculated", use_ui_filters: true } });
    expect(deps.store.currentFilters).toHaveBeenCalledWith("user-1", "active-view");
    await client.callTool({ name: "save_snapshot", arguments: { label: "x" } });
    expect(deps.store.saveSnapshot).toHaveBeenCalledWith("user-1", { label: "x" }, "active-view");
  });

  it("tells the model an unconfirmed open renders after the result", async () => {
    const deps = fakeDeps();
    (deps.coordinator.open as ReturnType<typeof vi.fn>).mockResolvedValue({ status: "unconfirmed", stage: "pending", viewId: "", waited_ms: 1500 });
    const client = await connect(deps);
    const text = textOf(await client.callTool({ name: "open_sales_console", arguments: {} }));
    expect(text).toContain("The view renders after this result. Call get_ui_status with wait_ms 15000 to confirm ready/failed.");
    const ready = textOf(await connect(fakeDeps()).then((other) => other.callTool({ name: "open_sales_console", arguments: {} })));
    expect(ready).not.toContain("renders after");
  });

  it("ignores store filters and uses /api/stats when calculated without use_ui_filters", async () => {
    const calls: ApiCall[] = [];
    const client = await connect(fakeDeps(), calls);
    const result = await client.callTool({
      name: "query_sales_data",
      arguments: { view: "calculated", filters: { status: "paid" } },
    });
    expect(textOf(result)).toContain('"total":98765');
    expect(textOf(result)).toContain('"key":"emea","value":4321');
    expect(calls[0]?.path).toBe("/api/stats");
    expect(calls[0]?.query).toMatchObject({ status: "paid", metric: "revenue" });
    expect(calls[0]?.query).not.toHaveProperty("region");
  });

  it("wires set_ui_filters, poll cap and ack through the coordinator", async () => {
    const deps = fakeDeps();
    const client = await connect(deps);
    await client.callTool({ name: "set_ui_filters", arguments: { region: "apac", apply: true } });
    expect(deps.coordinator.enqueue).toHaveBeenCalledWith("user-1", { kind: "apply", filters: { region: "apac" } }, 15000);
    await expect(
      client.callTool({ name: "poll_ui_commands", arguments: { viewId: "v1", wait_ms: 25001 } }),
    ).resolves.toMatchObject({ isError: true });
    await client.callTool({ name: "poll_ui_commands", arguments: { viewId: "v1", wait_ms: 25000 } });
    expect(deps.coordinator.poll).toHaveBeenCalledWith("user-1", "v1", 25000);
    await client.callTool({ name: "ack_ui_command", arguments: { viewId: "v1", command_id: "c1", ok: true, state: {} } });
    expect(deps.coordinator.ack).toHaveBeenCalled();
    expect(deps.store.sync).toHaveBeenCalled();
  });
});

describe("get_uploaded_file", () => {
  it("registers as a model-only tool", async () => {
    const { tools } = await (await connect(fakeDeps())).listTools();
    expect(tools).toHaveLength(13);
    const tool = tools.find((entry) => entry.name === "get_uploaded_file");
    expect((tool?._meta as { ui: { visibility: string[] } }).ui.visibility).toEqual(["model"]);
  });

  it("summary mode asks the API for the newest upload and returns columns", async () => {
    const calls: ApiCall[] = [];
    const client = await connect(fakeDeps(), calls);
    const result = await client.callTool({ name: "get_uploaded_file", arguments: { mode: "summary" } });
    expect(calls[0]).toMatchObject({ path: "/api/uploads/latest", sub: "user-1", query: { mode: "summary", max_bytes: 8000 } });
    expect(textOf(result)).toContain('"columns":["region","units"]');
    expect((result.content as unknown[]).length).toBe(1);
  });

  it("text mode returns the meta block plus the file text as its own block", async () => {
    const calls: ApiCall[] = [];
    const client = await connect(fakeDeps(), calls);
    const result = await client.callTool({ name: "get_uploaded_file", arguments: { id: "up-1", mode: "text", max_bytes: 512 } });
    expect(calls[0]).toMatchObject({ path: "/api/uploads/up-1", query: { mode: "text", max_bytes: 512 } });
    const blocks = result.content as { type: string; text: string }[];
    expect(blocks.map((block) => block.type)).toEqual(["text", "text"]);
    expect(blocks[0]?.text).not.toContain("emea,1");
    expect(blocks[1]?.text).toBe("region,units\nemea,1\napac,2");
    expect(result.structuredContent).not.toHaveProperty("text");
  });

  it("image mode returns an image block and keeps base64 out of structuredContent, text and the event log", async () => {
    const client = await connect(fakeDeps());
    const result = await client.callTool({ name: "get_uploaded_file", arguments: { mode: "image" } });
    const blocks = result.content as { type: string; data?: string; mimeType?: string; text?: string }[];
    expect(blocks.map((block) => block.type)).toEqual(["text", "image"]);
    expect(blocks[1]).toMatchObject({ data: PIXEL_BASE64, mimeType: "image/png" });
    expect(blocks[0]?.text).not.toContain(PIXEL_BASE64);
    expect(JSON.stringify(result.structuredContent)).not.toContain(PIXEL_BASE64);
    expect(await readFile(eventLogPath(), "utf8")).not.toContain(PIXEL_BASE64);
  });

  it("passes too_large through without an image block", async () => {
    const client = await connect(fakeDeps());
    const result = await client.callTool({ name: "get_uploaded_file", arguments: { id: "big", mode: "image" } });
    expect(result.structuredContent).toMatchObject({ status: "too_large", file: { image: { width: 9, height: 9 } } });
    expect((result.content as unknown[]).length).toBe(1);
  });

  it("maps an unknown id to not_found", async () => {
    const client = await connect(fakeDeps());
    const result = await client.callTool({ name: "get_uploaded_file", arguments: { id: "missing", mode: "summary" } });
    expect(result.structuredContent).toMatchObject({ status: "not_found" });
  });

  it("rejects max_bytes outside 256..32000", async () => {
    const client = await connect(fakeDeps());
    const outcome = await client
      .callTool({ name: "get_uploaded_file", arguments: { mode: "text", max_bytes: 100 } })
      .then((result) => result.isError === true)
      .catch(() => true);
    expect(outcome).toBe(true);
  });

  it("get_ui_state carries uploads and omits them when the API fails", async () => {
    const client = await connect(fakeDeps());
    const state = await client.callTool({ name: "get_ui_state", arguments: { source: "both", detail: "summary" } });
    expect(state.structuredContent).toMatchObject({ uploads: [{ id: "up-1", name: "sales.csv" }] });
    const broken: ApiClient = { get: async () => ({ ok: false as const, message: "down" }) };
    const server = new McpServer({ name: "test", version: "0.0.0" });
    registerTools(server, fakeDeps(), { api: broken });
    const lone = new Client({ name: "test-client", version: "0.0.0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), lone.connect(clientSide)]);
    const without = await lone.callTool({ name: "get_ui_state", arguments: { source: "both", detail: "summary" } });
    expect(without.structuredContent).not.toHaveProperty("uploads");
  });
});

describe("createApiClient", () => {
  it("returns an error result instead of throwing", async () => {
    const api = createApiClient({
      baseUrl: "http://127.0.0.1:1",
      issuer: { mintApiToken: async () => "api" },
      fetchImpl: (async () => {
        throw new Error("boom");
      }) as typeof fetch,
    });
    const result = await api.get("/api/orders", "u");
    expect(result).toMatchObject({ ok: false });
  });

  it("sends a bearer token and query", async () => {
    let seen: { url: string; auth: string | null } | undefined;
    const api = createApiClient({
      baseUrl: "http://api.test",
      issuer: { mintApiToken: async () => "tok" },
      fetchImpl: (async (url: string, init: RequestInit) => {
        seen = { url, auth: new Headers(init.headers).get("authorization") };
        return new Response(JSON.stringify({ ok: 1 }));
      }) as unknown as typeof fetch,
    });
    const result = await api.get("/api/stats", "u", { region: "na", skip: undefined });
    expect(result).toEqual({ ok: true, data: { ok: 1 } });
    expect(seen).toEqual({ url: "http://api.test/api/stats?region=na", auth: "Bearer tok" });
  });
});

describe("registerShellResource", () => {
  it("serves html with the origin meta tag and csp", async () => {
    const dir = await mkdtemp(join(tmpdir(), "shell-"));
    const file = join(dir, "index.html");
    await writeFile(file, "<!doctype html><html><head><title>x</title></head><body>shell</body></html>");
    const client = await connect(fakeDeps(), [], file);
    const read = await client.readResource({ uri: "ui://sales-console/shell.html" });
    const content = read.contents[0] as unknown as { text: string; mimeType: string; _meta: { ui: Record<string, unknown> } };
    expect(content.mimeType).toBe("text/html;profile=mcp-app");
    expect(content.text).toContain(`<meta name="poc-web-origin" content="${WEB_ORIGIN}">`);
    expect(content.text).toContain("shell</body>");
    expect(content._meta.ui).toMatchObject({
      csp: { frameDomains: [WEB_ORIGIN], connectDomains: [WEB_ORIGIN], resourceDomains: [WEB_ORIGIN] },
      domain: "abc.claudemcpcontent.com",
      prefersBorder: false,
      preferredDisplayMode: "fullscreen",
    });
  });

  it("serves a placeholder when the shell is not built", async () => {
    const client = await connect(fakeDeps(), [], join(tmpdir(), "missing-shell", "index.html"));
    const read = await client.readResource({ uri: "ui://sales-console/shell.html" });
    const text = (read.contents[0] as { text: string }).text;
    expect(text).toContain("not built");
    expect(text).toContain("poc-web-origin");
  });
});

describe("open_sales_console entry point", () => {
  it("declares the global entrypoint only on open_sales_console", async () => {
    const client = await connect(fakeDeps());
    const { tools } = await client.listTools();
    for (const tool of tools) {
      const meta = tool._meta as Record<string, unknown>;
      if (tool.name === "open_sales_console") expect(meta["openai/ui"]).toEqual({ entrypoints: [{ type: "global" }] });
      else expect(meta["openai/ui"]).toBeUndefined();
    }
  });
});
