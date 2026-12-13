import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import {
  TOOL_INPUT_SCHEMAS,
  TOOL_NAMES,
  TOOL_RESULT_SCHEMAS,
  TOOL_VISIBILITY,
  type ToolDeps,
  type ToolName,
} from "@poc/shared";
import { subFromContext } from "../http/context.js";
import { createApiClient, type ApiClient } from "./api-client.js";
import { appendEvent } from "./event-log.js";
import { createHandlers } from "./handlers.js";
import { modelText } from "./model-text.js";
import { SHELL_RESOURCE_URI } from "./shell-resource.js";

const DESCRIPTIONS: Record<ToolName, string> = {
  open_sales_console: "Open the sales console UI in the chat. Waits briefly for ready or failed; unconfirmed means the view renders after this result, so follow up with get_ui_status.",
  get_ui_status: "Read the open sales console status, optionally waiting up to wait_ms.",
  get_ui_state: "Read what the user sees (filters, events, snapshot) from the sales console state.",
  query_sales_data: "Query sales orders (raw) or aggregates (calculated), optionally with the UI filters.",
  set_ui_filters: "Set filters in the open sales console and wait until the view applies them.",
  save_snapshot: "Save a labelled snapshot of the current sales console state.",
  get_asset_fetch_log: "Read the website asset fetch log to see which assets were fetched or cached.",
  get_uploaded_file:
    "Read a file the user uploaded in the sales console (default: newest). mode summary: type, size, CSV columns and stats. text: file content cut at max_bytes. image: the picture as an image block.",
  report_ui_ready: "App only. Report shell readiness stage.",
  mint_ui_token: "App only. Mint a short-lived token for the embedded website.",
  sync_ui_state: "App only. Push the website state snapshot and events.",
  poll_ui_commands: "App only. Long-poll for model-driven UI commands.",
  ack_ui_command: "App only. Acknowledge an executed UI command.",
};

/** Claude renders the view only after the open call returns; the model must not read unconfirmed as failure. */
export const UNCONFIRMED_HINT =
  "The view renders after this result. Call get_ui_status with wait_ms 15000 to confirm ready/failed.";

function openSummary(result: Record<string, unknown>): string {
  const base = `Sales console ${String(result.status)} at stage ${String(result.stage)}.`;
  return result.status === "unconfirmed" ? `${base} ${UNCONFIRMED_HINT}` : base;
}

function cause(result: Record<string, unknown>): string {
  return typeof result.message === "string" ? ` ${result.message}` : "";
}

function uploadSummary(result: Record<string, unknown>): string {
  const file = result.file as { name?: unknown; summary?: unknown } | undefined;
  const subject = file === undefined ? "" : ` ${String(file.name)}: ${String(file.summary)}.`;
  return `Uploaded file (${String(result.status)}).${subject}${cause(result)}`;
}

const SUMMARIZERS: Record<ToolName, (result: Record<string, unknown>) => string> = {
  open_sales_console: openSummary,
  get_ui_status: (result) => `Sales console ${String(result.status)} at stage ${String(result.stage)}.`,
  get_ui_state: (result) => `UI state status: ${String(result.status)}.`,
  query_sales_data: (result) => `Sales data query (${String(result.status)}).${cause(result)}`,
  set_ui_filters: (result) => `Filters ${String(result.status)}.${cause(result)}`,
  save_snapshot: (result) => `Snapshot ${String(result.id)}: ${String(result.summary)}`,
  get_asset_fetch_log: (result) => `Asset log: ${String(result.status)}.${cause(result)}`,
  get_uploaded_file: uploadSummary,
  report_ui_ready: () => "Readiness recorded.",
  mint_ui_token: () => "Token minted.",
  sync_ui_state: () => "State synced.",
  poll_ui_commands: (result) => `Commands: ${Array.isArray(result.commands) ? result.commands.length : 0}.`,
  ack_ui_command: () => "Command acknowledged.",
};

type ContentBlock = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

/** Bulky payloads (file text, base64 image) become their own content blocks, never structuredContent, model text or the event log. */
export function splitBlocks(result: Record<string, unknown>): { slim: Record<string, unknown>; blocks: ContentBlock[] } {
  const { text, image, ...slim } = result;
  const blocks: ContentBlock[] = [];
  if (typeof text === "string") blocks.push({ type: "text", text });
  const picture = image as { data?: unknown; mimeType?: unknown } | undefined;
  if (typeof picture?.data === "string" && typeof picture.mimeType === "string") {
    blocks.push({ type: "image", data: picture.data, mimeType: picture.mimeType });
  }
  return { slim, blocks };
}

const BLOCK_TOOLS: ReadonlySet<ToolName> = new Set(["get_uploaded_file"]);

const MODEL_TOOLS: ReadonlySet<ToolName> = new Set(
  TOOL_NAMES.filter((name) => (TOOL_VISIBILITY[name] as readonly string[]).includes("model")),
);

function toolMeta(name: ToolName) {
  const ui = { visibility: [...TOOL_VISIBILITY[name]] };
  if (name !== "open_sales_console") return { ui };
  return { ui: { ...ui, resourceUri: SHELL_RESOURCE_URI }, "openai/ui": { entrypoints: [{ type: "global" }] } };
}

export interface RegisterToolsOptions {
  api?: ApiClient;
}

function defaultApiClient(deps: ToolDeps): ApiClient {
  const baseUrl = process.env.API_INTERNAL_URL?.trim() || deps.env.publicWebUrl;
  return createApiClient({ baseUrl, issuer: deps.issuer });
}

export function registerTools(server: McpServer, deps: ToolDeps, options: RegisterToolsOptions = {}): void {
  const handlers = createHandlers(deps, options.api ?? defaultApiClient(deps)) as unknown as Record<
    ToolName,
    (sub: string, input: unknown) => Promise<Record<string, unknown>>
  >;
  for (const name of TOOL_NAMES) {
    const handler = handlers[name];
    registerAppTool(
      server,
      name,
      {
        description: DESCRIPTIONS[name],
        inputSchema: TOOL_INPUT_SCHEMAS[name],
        outputSchema: TOOL_RESULT_SCHEMAS[name],
        _meta: toolMeta(name),
      },
      async (args: unknown, ctx: ServerContext) => {
        const startedAt = Date.now();
        let sub: string | undefined;
        let result: Record<string, unknown> | undefined;
        let failure: unknown;
        try {
          sub = subFromContext(ctx);
          const full = await handler(sub, args);
          const { slim, blocks } = BLOCK_TOOLS.has(name) ? splitBlocks(full) : { slim: full, blocks: [] };
          result = slim;
          const summary = SUMMARIZERS[name](slim);
          const text = MODEL_TOOLS.has(name) ? modelText(name, summary, slim) : summary;
          return { content: [{ type: "text" as const, text }, ...blocks], structuredContent: slim };
        } catch (error) {
          failure = error;
          throw error;
        } finally {
          await appendEvent({ tool: name, sub, startedAt, input: args, result, error: failure });
        }
      },
    );
  }
}
