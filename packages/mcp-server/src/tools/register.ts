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
import { createHandlers } from "./handlers.js";
import { SHELL_RESOURCE_URI } from "./shell-resource.js";

const DESCRIPTIONS: Record<ToolName, string> = {
  open_sales_console: "Open the sales console UI in the chat and wait until it reports ready, failed or unconfirmed.",
  get_ui_status: "Read the open sales console status, optionally waiting up to wait_ms.",
  get_ui_state: "Read what the user sees (filters, events, snapshot) from the sales console state.",
  query_sales_data: "Query sales orders (raw) or aggregates (calculated), optionally with the UI filters.",
  set_ui_filters: "Set filters in the open sales console and wait until the view applies them.",
  save_snapshot: "Save a labelled snapshot of the current sales console state.",
  get_asset_fetch_log: "Read the website asset fetch log to see which assets were fetched or cached.",
  report_ui_ready: "App only. Report shell readiness stage.",
  mint_ui_token: "App only. Mint a short-lived token for the embedded website.",
  sync_ui_state: "App only. Push the website state snapshot and events.",
  poll_ui_commands: "App only. Long-poll for model-driven UI commands.",
  ack_ui_command: "App only. Acknowledge an executed UI command.",
};

const SUMMARIZERS: Record<ToolName, (result: Record<string, unknown>) => string> = {
  open_sales_console: (r) => `Sales console ${String(r.status)} at stage ${String(r.stage)}.`,
  get_ui_status: (r) => `Sales console ${String(r.status)} at stage ${String(r.stage)}.`,
  get_ui_state: (r) => `UI state status: ${String(r.status)}.`,
  query_sales_data: (r) => `Sales data query: ${String(r.status)}.`,
  set_ui_filters: (r) => `Filters ${String(r.status)}.`,
  save_snapshot: (r) => `Snapshot ${String(r.id)}: ${String(r.summary)}`,
  get_asset_fetch_log: (r) => `Asset log: ${String(r.status)}.`,
  report_ui_ready: () => "Readiness recorded.",
  mint_ui_token: () => "Token minted.",
  sync_ui_state: () => "State synced.",
  poll_ui_commands: (r) => `Commands: ${Array.isArray(r.commands) ? r.commands.length : 0}.`,
  ack_ui_command: () => "Command acknowledged.",
};

function toolMeta(name: ToolName) {
  const ui = { visibility: [...TOOL_VISIBILITY[name]] };
  return name === "open_sales_console" ? { ui: { ...ui, resourceUri: SHELL_RESOURCE_URI } } : { ui };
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
        const result = await handler(subFromContext(ctx), args);
        return {
          content: [{ type: "text" as const, text: SUMMARIZERS[name](result) }],
          structuredContent: result,
        };
      },
    );
  }
}
