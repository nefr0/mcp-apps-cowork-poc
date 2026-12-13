import { z } from "zod";

export const Region = z.enum(["na", "emea", "apac", "latam"]);
export type Region = z.infer<typeof Region>;

export const Category = z.enum(["hardware", "software", "services", "support"]);
export type Category = z.infer<typeof Category>;

export const OrderStatus = z.enum(["paid", "pending", "refunded", "cancelled"]);
export type OrderStatus = z.infer<typeof OrderStatus>;

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD");

export const Filters = z.object({
  region: Region.optional(),
  category: Category.optional(),
  status: OrderStatus.optional(),
  date_from: IsoDate.optional(),
  date_to: IsoDate.optional(),
});
export type Filters = z.infer<typeof Filters>;

export const Order = z.object({
  id: z.string(),
  date: IsoDate,
  region: Region,
  category: Category,
  status: OrderStatus,
  product_id: z.string(),
  customer: z.string(),
  quantity: z.number().int(),
  amount: z.number(),
});
export type Order = z.infer<typeof Order>;

export const OrderSort = z.enum(["date", "-date", "amount", "-amount"]);
export type OrderSort = z.infer<typeof OrderSort>;

export const OrdersQuery = Filters.extend({
  page: z.number().int().min(1).default(1),
  page_size: z.number().int().min(1).max(200).default(50),
  sort: OrderSort.optional(),
});
export type OrdersQuery = z.infer<typeof OrdersQuery>;

export const OrdersPage = z.object({
  rows: z.array(Order),
  page: z.number().int(),
  page_size: z.number().int(),
  total: z.number().int(),
});
export type OrdersPage = z.infer<typeof OrdersPage>;

export const Metric = z.enum(["revenue", "orders", "avg_order"]);
export type Metric = z.infer<typeof Metric>;

export const GroupBy = z.enum(["region", "category", "status", "month"]);
export type GroupBy = z.infer<typeof GroupBy>;

export const StatsQuery = Filters.extend({
  metric: Metric.default("revenue"),
  group_by: GroupBy.optional(),
});
export type StatsQuery = z.infer<typeof StatsQuery>;

export const Stats = z.object({
  metric: Metric,
  group_by: GroupBy.optional(),
  total: z.number(),
  count: z.number().int(),
  groups: z.array(z.object({ key: z.string(), value: z.number(), count: z.number().int() })),
});
export type Stats = z.infer<typeof Stats>;

export const Product = z.object({
  id: z.string(),
  name: z.string(),
  category: Category,
  price: z.number(),
});
export type Product = z.infer<typeof Product>;

export const Me = z.object({ sub: z.string(), name: z.string() });
export type Me = z.infer<typeof Me>;

export const ApplyInput = z.object({
  filters: Filters,
  /** Scenario growth applied to matched revenue, in percent. */
  growth_pct: z.number().min(-100).max(1000).optional(),
});
export type ApplyInput = z.infer<typeof ApplyInput>;

export const ApplyResult = z.object({
  status: z.string(),
  filters: Filters,
  matched: z.number().int(),
  revenue: z.number(),
  avg_order: z.number(),
  growth_pct: z.number(),
  projected_revenue: z.number(),
});
export type ApplyResult = z.infer<typeof ApplyResult>;

export const LinkCreate = z.object({ code: z.string() });
export type LinkCreate = z.infer<typeof LinkCreate>;

export const LinkPoll = z.object({
  status: z.enum(["pending", "ok"]),
  token: z.string().optional(),
  exp: z.number().optional(),
});
export type LinkPoll = z.infer<typeof LinkPoll>;

/** Scopes the auth server supports; the MCP PRM advertises the same list. */
export const OIDC_SCOPES = ["openid", "profile", "offline_access"] as const;

export const UI_STAGES = ["shell_ready", "site_loaded", "authed", "data_ready"] as const;
export const Stage = z.enum(UI_STAGES);
export type Stage = z.infer<typeof Stage>;

export const UiMode = z.enum(["iframe", "inline"]);
export type UiMode = z.infer<typeof UiMode>;

export const UiStatus = z.object({
  status: z.enum(["ready", "failed", "unconfirmed"]),
  stage: z.string(),
  reason: z.string().optional(),
  viewId: z.string(),
  waited_ms: z.number(),
});
export type UiStatus = z.infer<typeof UiStatus>;

export const UiCommand = z.object({
  id: z.string(),
  kind: z.enum(["set_filters", "apply"]),
  filters: Filters.optional(),
});
export type UiCommand = z.infer<typeof UiCommand>;

export const StateEventKind = z.enum(["fetch", "calc", "action"]);
export type StateEventKind = z.infer<typeof StateEventKind>;

export const StateEvent = z.object({
  kind: StateEventKind,
  summary: z.string(),
  ts: z.number(),
});
export type StateEvent = z.infer<typeof StateEvent>;

// uploads
export const UploadKind = z.enum(["csv", "text", "json", "pdf", "image"]);
export type UploadKind = z.infer<typeof UploadKind>;

export const UploadInfo = z.object({
  id: z.string(),
  name: z.string().max(120),
  kind: UploadKind,
  mime: z.string(),
  size: z.number().int(),
  created_at: z.number(),
  summary: z.string().max(200),
});
export type UploadInfo = z.infer<typeof UploadInfo>;

export const UploadDetail = UploadInfo.extend({
  csv: z
    .object({
      columns: z.array(z.string()).max(20),
      rows: z.number().int(),
      numeric: z.record(z.string(), z.object({ min: z.number(), max: z.number(), mean: z.number() })),
      /** First 5 data rows, cells cut at 80 chars. */
      head: z.array(z.array(z.string().max(80))),
    })
    .optional(),
  image: z.object({ width: z.number().int(), height: z.number().int() }).optional(),
  excerpt: z.string().max(2000).optional(),
});
export type UploadDetail = z.infer<typeof UploadDetail>;

const WaitMs = z.number().int().min(0).max(25000);
const OpenId = z.string().optional();
const UiState = z.record(z.string(), z.unknown());
const Ack = z.object({ status: z.string() });

// open_sales_console
export const OpenSalesConsoleInput = z.object({
  open_id: OpenId,
  mode: UiMode.optional(),
  filters: Filters.optional(),
});
export type OpenSalesConsoleInput = z.infer<typeof OpenSalesConsoleInput>;
export const OpenSalesConsoleResult = UiStatus;
export type OpenSalesConsoleResult = z.infer<typeof OpenSalesConsoleResult>;

// get_ui_status
export const GetUiStatusInput = z.object({ wait_ms: WaitMs.optional() });
export type GetUiStatusInput = z.infer<typeof GetUiStatusInput>;
export const GetUiStatusResult = UiStatus;
export type GetUiStatusResult = z.infer<typeof GetUiStatusResult>;

// get_ui_state
export const GetUiStateInput = z.object({
  source: z.enum(["backend", "user", "both"]),
  detail: z.enum(["summary", "raw"]),
  since: z.number().optional(),
  limit: z.number().int().min(1).max(50).optional(),
});
export type GetUiStateInput = z.infer<typeof GetUiStateInput>;
export const GetUiStateResult = z.object({
  status: z.string(),
  filters: Filters.optional(),
  backend: z.array(StateEvent).optional(),
  user: z.array(StateEvent).optional(),
  snapshot: UiState.optional(),
  /** Files the user uploaded, newest first. Omitted when the API is unreachable. */
  uploads: z.array(UploadInfo).optional(),
});
export type GetUiStateResult = z.infer<typeof GetUiStateResult>;

// query_sales_data
export const QuerySalesDataInput = z.object({
  view: z.enum(["raw", "calculated"]),
  use_ui_filters: z.boolean().optional(),
  filters: Filters.optional(),
  metric: Metric.optional(),
  group_by: GroupBy.optional(),
  limit: z.number().int().min(1).max(50).optional(),
});
export type QuerySalesDataInput = z.infer<typeof QuerySalesDataInput>;
export const QuerySalesDataResult = z.object({
  status: z.string(),
  filters: Filters.optional(),
  rows: z.array(Order).optional(),
  total: z.number().int().optional(),
  stats: Stats.optional(),
  /** Error cause when status is "error". */
  message: z.string().optional(),
});
export type QuerySalesDataResult = z.infer<typeof QuerySalesDataResult>;

// set_ui_filters
export const SetUiFiltersInput = Filters.extend({ apply: z.boolean().optional() });
export type SetUiFiltersInput = z.infer<typeof SetUiFiltersInput>;
export const SetUiFiltersResult = z.object({
  status: z.enum(["applied", "failed", "no_active_view", "timeout"]),
  state: UiState.optional(),
  /** Error cause when status is "failed". */
  message: z.string().optional(),
});
export type SetUiFiltersResult = z.infer<typeof SetUiFiltersResult>;

// save_snapshot
export const SaveSnapshotInput = z.object({ label: z.string().min(1).max(100) });
export type SaveSnapshotInput = z.infer<typeof SaveSnapshotInput>;
export const SaveSnapshotResult = z.object({
  status: z.string(),
  id: z.string(),
  summary: z.string(),
});
export type SaveSnapshotResult = z.infer<typeof SaveSnapshotResult>;

// get_asset_fetch_log
export const GetAssetFetchLogInput = z.object({
  since: z.number().optional(),
  viewId: z.string().optional(),
});
export type GetAssetFetchLogInput = z.infer<typeof GetAssetFetchLogInput>;
export const GetAssetFetchLogResult = z.object({
  status: z.string(),
  entries: z.array(z.record(z.string(), z.unknown())),
  /** Error cause when status is "error". */
  message: z.string().optional(),
});
export type GetAssetFetchLogResult = z.infer<typeof GetAssetFetchLogResult>;

// get_uploaded_file
export const GetUploadedFileInput = z.object({
  /** Defaults to the newest upload. */
  id: z.string().optional(),
  mode: z.enum(["summary", "text", "image"]),
  max_bytes: z.number().int().min(256).max(32000).default(8000),
});
export type GetUploadedFileInput = z.infer<typeof GetUploadedFileInput>;
export const GetUploadedFileResult = z.object({
  status: z.enum(["ok", "not_found", "too_large", "unsupported", "error"]),
  file: UploadDetail.optional(),
  /** Stripped from structuredContent by the MCP server and sent as its own content block. */
  text: z.string().optional(),
  truncated: z.boolean().optional(),
  /** Stripped from structuredContent by the MCP server and sent as an image content block. */
  image: z.object({ mimeType: z.string(), data: z.string() }).optional(),
  message: z.string().optional(),
});
export type GetUploadedFileResult = z.infer<typeof GetUploadedFileResult>;

// report_ui_ready (app only)
export const ReportUiReadyInput = z.object({
  open_id: OpenId,
  viewId: z.string(),
  /** "pending" records progress (stage) without resolving the open. */
  status: z.enum(["pending", "ready", "failed"]),
  stage: z.string(),
  reason: z.string().optional(),
  ancestorOrigins: z.array(z.string()).optional(),
  /** Host capabilities seen by the shell (E9 logging); ignored by the coordinator. */
  host: z
    .object({
      message: z.array(z.string()).optional(),
      updateModelContext: z.array(z.string()).optional(),
      sandbox: z.unknown().optional(),
      version: z.unknown().optional(),
    })
    .optional(),
});
export type ReportUiReadyInput = z.infer<typeof ReportUiReadyInput>;
export const ReportUiReadyResult = Ack;
export type ReportUiReadyResult = z.infer<typeof ReportUiReadyResult>;

// mint_ui_token (app only)
export const MintUiTokenInput = z.object({ viewId: z.string() });
export type MintUiTokenInput = z.infer<typeof MintUiTokenInput>;
export const MintUiTokenResult = z.object({
  status: z.string(),
  token: z.string(),
  exp: z.number(),
});
export type MintUiTokenResult = z.infer<typeof MintUiTokenResult>;

// sync_ui_state (app only)
export const SyncUiStateInput = z.object({
  viewId: z.string(),
  snapshot: UiState,
  events: z.array(StateEvent),
});
export type SyncUiStateInput = z.infer<typeof SyncUiStateInput>;
export const SyncUiStateResult = Ack;
export type SyncUiStateResult = z.infer<typeof SyncUiStateResult>;

// poll_ui_commands (app only)
export const PollUiCommandsInput = z.object({ viewId: z.string(), wait_ms: WaitMs });
export type PollUiCommandsInput = z.infer<typeof PollUiCommandsInput>;
export const PollUiCommandsResult = z.object({
  status: z.string(),
  commands: z.array(UiCommand),
});
export type PollUiCommandsResult = z.infer<typeof PollUiCommandsResult>;

// ack_ui_command (app only)
export const AckUiCommandInput = z.object({
  viewId: z.string(),
  command_id: z.string(),
  ok: z.boolean(),
  state: UiState,
});
export type AckUiCommandInput = z.infer<typeof AckUiCommandInput>;
export const AckUiCommandResult = Ack;
export type AckUiCommandResult = z.infer<typeof AckUiCommandResult>;

// view tools (model-facing, executed by the live website through the bridge)
export const ViewTab = z.enum(["dashboard", "orders", "analytics", "settings"]);
export type ViewTab = z.infer<typeof ViewTab>;
export const ViewNavigateInput = z.object({ tab: ViewTab });
export type ViewNavigateInput = z.infer<typeof ViewNavigateInput>;
export const ViewSetFiltersInput = SetUiFiltersInput;
export type ViewSetFiltersInput = z.infer<typeof ViewSetFiltersInput>;
export const ViewGetStateInput = z.object({ detail: z.enum(["summary", "raw"]) });
export type ViewGetStateInput = z.infer<typeof ViewGetStateInput>;
export const ViewClickActionInput = z.object({
  action: z.enum(["save_snapshot", "server_recalc"]),
  label: z.string().min(1).max(100).optional(),
});
export type ViewClickActionInput = z.infer<typeof ViewClickActionInput>;

export const VIEW_TOOL_NAMES = ["view_navigate", "view_set_filters", "view_get_state", "view_click_action"] as const;
export type ViewToolName = (typeof VIEW_TOOL_NAMES)[number];

export const VIEW_TOOL_INPUT_SCHEMAS = {
  view_navigate: ViewNavigateInput,
  view_set_filters: ViewSetFiltersInput,
  view_get_state: ViewGetStateInput,
  view_click_action: ViewClickActionInput,
} as const;

export const TOOL_NAMES = [
  "open_sales_console",
  "get_ui_status",
  "get_ui_state",
  "query_sales_data",
  "set_ui_filters",
  "save_snapshot",
  "get_asset_fetch_log",
  "get_uploaded_file",
  "report_ui_ready",
  "mint_ui_token",
  "sync_ui_state",
  "poll_ui_commands",
  "ack_ui_command",
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export const APP_ONLY_TOOLS = [
  "report_ui_ready",
  "mint_ui_token",
  "sync_ui_state",
  "poll_ui_commands",
  "ack_ui_command",
] as const;

export type ToolVisibility = "model" | "app";

/** `_meta.ui.visibility` per tool, from the design Tools table. */
export const TOOL_VISIBILITY: Record<ToolName, readonly ToolVisibility[]> = {
  open_sales_console: ["model", "app"],
  get_ui_status: ["model"],
  get_ui_state: ["model"],
  query_sales_data: ["model", "app"],
  set_ui_filters: ["model"],
  save_snapshot: ["model", "app"],
  get_asset_fetch_log: ["model"],
  get_uploaded_file: ["model"],
  report_ui_ready: ["app"],
  mint_ui_token: ["app"],
  sync_ui_state: ["app"],
  poll_ui_commands: ["app"],
  ack_ui_command: ["app"],
};

export const TOOL_INPUT_SCHEMAS = {
  open_sales_console: OpenSalesConsoleInput,
  get_ui_status: GetUiStatusInput,
  get_ui_state: GetUiStateInput,
  query_sales_data: QuerySalesDataInput,
  set_ui_filters: SetUiFiltersInput,
  save_snapshot: SaveSnapshotInput,
  get_asset_fetch_log: GetAssetFetchLogInput,
  get_uploaded_file: GetUploadedFileInput,
  report_ui_ready: ReportUiReadyInput,
  mint_ui_token: MintUiTokenInput,
  sync_ui_state: SyncUiStateInput,
  poll_ui_commands: PollUiCommandsInput,
  ack_ui_command: AckUiCommandInput,
} as const;

export const TOOL_RESULT_SCHEMAS = {
  open_sales_console: OpenSalesConsoleResult,
  get_ui_status: GetUiStatusResult,
  get_ui_state: GetUiStateResult,
  query_sales_data: QuerySalesDataResult,
  set_ui_filters: SetUiFiltersResult,
  save_snapshot: SaveSnapshotResult,
  get_asset_fetch_log: GetAssetFetchLogResult,
  get_uploaded_file: GetUploadedFileResult,
  report_ui_ready: ReportUiReadyResult,
  mint_ui_token: MintUiTokenResult,
  sync_ui_state: SyncUiStateResult,
  poll_ui_commands: PollUiCommandsResult,
  ack_ui_command: AckUiCommandResult,
} as const;
