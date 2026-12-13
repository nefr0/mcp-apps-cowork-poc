import type { z } from "zod";
import type {
  Filters,
  GetUploadedFileResult,
  Order,
  OrdersPage,
  Stats,
  ToolDeps,
  ToolName,
  UiCommand,
  UploadInfo,
  TOOL_INPUT_SCHEMAS,
  TOOL_RESULT_SCHEMAS,
} from "@poc/shared";
import type { ApiClient, ApiQuery } from "./api-client.js";

const SET_FILTERS_TIMEOUT_MS = 15_000;
const POLL_WAIT_CAP_MS = 25_000;
const RAW_LIMIT_CAP = 50;

type Inputs = { [N in ToolName]: z.output<(typeof TOOL_INPUT_SCHEMAS)[N]> };
type Results = { [N in ToolName]: z.output<(typeof TOOL_RESULT_SCHEMAS)[N]> };

export type ToolHandler<N extends ToolName> = (sub: string, input: Inputs[N]) => Promise<Results[N]>;
export type ToolHandlers = { [N in ToolName]: ToolHandler<N> };

function definedOnly(filters: Filters): Filters {
  const entries = Object.entries(filters).filter(([, value]) => value !== undefined);
  return Object.fromEntries(entries) as Filters;
}

export function mergeFilters(base: Filters, override: Filters | undefined): Filters {
  return { ...definedOnly(base), ...definedOnly(override ?? {}) };
}

function filterQuery(filters: Filters): ApiQuery {
  return { ...filters };
}

type QueryInput = Inputs["query_sales_data"];
type QueryResult = Results["query_sales_data"];

async function queryRaw(api: ApiClient, sub: string, input: QueryInput, filters: Filters): Promise<QueryResult> {
  const limit = Math.min(input.limit ?? RAW_LIMIT_CAP, RAW_LIMIT_CAP);
  const query = { ...filterQuery(filters), page: 1, page_size: limit };
  const result = await api.get<OrdersPage>("/api/orders", sub, query);
  if (!result.ok) return { status: "error", filters, message: result.message };
  const rows: Order[] = result.data.rows.slice(0, limit);
  return { status: "ok", filters, rows, total: result.data.total };
}

async function queryCalculated(api: ApiClient, sub: string, input: QueryInput, filters: Filters): Promise<QueryResult> {
  const query = { ...filterQuery(filters), metric: input.metric ?? "revenue", group_by: input.group_by };
  const result = await api.get<Stats>("/api/stats", sub, query);
  if (!result.ok) return { status: "error", filters, message: result.message };
  return { status: "ok", filters, stats: result.data };
}

function createQueryHandler(deps: ToolDeps, api: ApiClient): ToolHandler<"query_sales_data"> {
  return async (sub, input) => {
    const filters = input.use_ui_filters
      ? mergeFilters(deps.store.currentFilters(sub, deps.coordinator.activeViewId(sub)), input.filters)
      : mergeFilters({}, input.filters);
    return input.view === "raw" ? queryRaw(api, sub, input, filters) : queryCalculated(api, sub, input, filters);
  };
}

/** Shape of GET /api/debug/asset-log (packages/api/src/debug.ts). */
interface AssetLogResponse {
  assets?: Record<string, Record<string, unknown>>;
  resource_timing?: Record<string, Record<string, unknown>>;
}

function toEntries(source: string, key: string, rows: AssetLogResponse["assets"]): Record<string, unknown>[] {
  return Object.entries(rows ?? {}).map(([name, summary]) => ({ source, [key]: name, ...summary }));
}

/** One entry per asset: "server" rows count network vs 304 hits, "browser" rows count transferSize 0 cache hits. */
function createAssetLogHandler(api: ApiClient): ToolHandler<"get_asset_fetch_log"> {
  return async (sub, input) => {
    const result = await api.get<AssetLogResponse>("/api/debug/asset-log", sub, { since: input.since, viewId: input.viewId });
    if (!result.ok) return { status: "error", entries: [], message: result.message };
    const entries = [
      ...toEntries("server", "path", result.data.assets),
      ...toEntries("browser", "name", result.data.resource_timing),
    ];
    return { status: "ok", entries };
  };
}

function createUploadedFileHandler(api: ApiClient): ToolHandler<"get_uploaded_file"> {
  return async (sub, input) => {
    const path = `/api/uploads/${encodeURIComponent(input.id ?? "latest")}`;
    const result = await api.get<GetUploadedFileResult>(path, sub, { mode: input.mode, max_bytes: input.max_bytes });
    if (result.ok) return result.data;
    // ApiClient drops the body of non-2xx answers; the API answers 404 for unknown ids and other users' ids.
    if (result.message.endsWith("HTTP 404")) return { status: "not_found", message: "No such upload." };
    return { status: "error", message: result.message };
  };
}

/** Uploads ride along with the UI state; an unreachable API only drops that field. */
function createUiStateHandler(deps: ToolDeps, api: ApiClient): ToolHandler<"get_ui_state"> {
  return async (sub, input) => {
    const state = deps.store.query(sub, input, deps.coordinator.activeViewId(sub));
    const uploads = await api.get<UploadInfo[]>("/api/uploads", sub);
    return uploads.ok ? { ...state, uploads: uploads.data } : state;
  };
}

function createSetFiltersHandler(deps: ToolDeps): ToolHandler<"set_ui_filters"> {
  return async (sub, input) => {
    const { apply, ...rest } = input;
    const filters = definedOnly(rest);
    const kind: UiCommand["kind"] = apply === true ? "apply" : "set_filters";
    // apply without filters promotes the user's draft in the view.
    const command = Object.keys(filters).length === 0 ? { kind } : { kind, filters };
    const result = await deps.coordinator.enqueue(sub, command, SET_FILTERS_TIMEOUT_MS);
    const { status, state, message } = result;
    return { status, ...(state === undefined ? {} : { state }), ...(message === undefined ? {} : { message }) };
  };
}

function createAppHandlers(deps: ToolDeps): Pick<
  ToolHandlers,
  "report_ui_ready" | "mint_ui_token" | "sync_ui_state" | "poll_ui_commands" | "ack_ui_command"
> {
  return {
    report_ui_ready: async (sub, input) => {
      deps.coordinator.reportReady(sub, input);
      return { status: "ok" };
    },
    mint_ui_token: async (sub, input) => {
      const minted = await deps.issuer.mintUiToken(sub, input.viewId);
      return { status: "ok", token: minted.token, exp: minted.exp };
    },
    sync_ui_state: async (sub, input) => {
      deps.store.sync(sub, input);
      return { status: "ok" };
    },
    poll_ui_commands: async (sub, input) => {
      const waitMs = Math.min(input.wait_ms, POLL_WAIT_CAP_MS);
      return { status: "ok", commands: await deps.coordinator.poll(sub, input.viewId, waitMs) };
    },
    ack_ui_command: async (sub, input) => {
      deps.store.sync(sub, { viewId: input.viewId, snapshot: input.state, events: [] });
      deps.coordinator.ack(sub, input);
      return { status: "ok" };
    },
  };
}

function createModelHandlers(deps: ToolDeps): Pick<ToolHandlers, "open_sales_console" | "get_ui_status" | "save_snapshot"> {
  return {
    open_sales_console: (sub, input) => deps.coordinator.open(sub, { open_id: input.open_id }, deps.env.openWaitMs),
    get_ui_status: (sub, input) => deps.coordinator.status(sub, input.wait_ms ?? 0),
    save_snapshot: async (sub, input) => deps.store.saveSnapshot(sub, input, deps.coordinator.activeViewId(sub)),
  };
}

export function createHandlers(deps: ToolDeps, api: ApiClient): ToolHandlers {
  return {
    ...createModelHandlers(deps),
    ...createAppHandlers(deps),
    query_sales_data: createQueryHandler(deps, api),
    set_ui_filters: createSetFiltersHandler(deps),
    get_asset_fetch_log: createAssetLogHandler(api),
    get_ui_state: createUiStateHandler(deps, api),
    get_uploaded_file: createUploadedFileHandler(api),
  };
}
