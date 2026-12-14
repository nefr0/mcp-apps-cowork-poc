import {
  VIEW_TOOL_INPUT_SCHEMAS,
  type CommandResult,
  type Filters,
  type Transport,
  type UiCommand,
  type ViewTab,
  type ViewToolName,
} from "@poc/shared/browser";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router";
import { useTransport } from "../context/transport";
import { useView } from "../context/view";
import { saveSnapshot, serverRecalc, summarizeAction } from "../data/actions";
import { listUploads } from "../data/uploads";
import { ordersQuery, postApply, PREVIEW_PAGE_SIZE, statsQuery } from "../data/api";

type ViewHandle = ReturnType<typeof useView>;

interface CommandContext {
  transport: Transport;
  queryClient: QueryClient;
  view: ViewHandle;
}

async function stateSummary(context: CommandContext, filters: Filters): Promise<Record<string, unknown>> {
  const { transport, queryClient } = context;
  const [page, totals] = await Promise.all([
    queryClient.fetchQuery(ordersQuery(transport, filters, { page: 1, pageSize: PREVIEW_PAGE_SIZE })),
    queryClient.fetchQuery(statsQuery(transport, filters, "revenue")),
  ]);
  return { filters, matched: page.total, revenue: totals.total, orders: totals.count };
}

/**
 * cmd.filters (when present) merge into the applied set for both kinds; apply without
 * filters promotes the user's draft. apply also posts the scenario to the API.
 */
async function execute(cmd: UiCommand, context: CommandContext): Promise<Record<string, unknown>> {
  const { view, transport } = context;
  const filters = cmd.filters === undefined && cmd.kind === "apply" ? view.applyFilters() : view.applyFilters({ ...view.applied, ...cmd.filters });
  if (cmd.kind === "set_filters") return stateSummary(context, filters);
  const scenario = await postApply(transport, filters);
  return {
    ...(await stateSummary(context, filters)),
    scenario: scenario.status,
    growth_pct: scenario.growth_pct,
    projected_revenue: scenario.projected_revenue,
  };
}

async function runCommand(cmd: UiCommand, context: CommandContext): Promise<CommandResult> {
  try {
    const state = await execute(cmd, context);
    context.transport.emit({ kind: "action", summary: summarizeAction(`command_${cmd.kind}`, { ...state, draft: state.filters }) });
    return { ok: true, state };
  } catch (cause) {
    return { ok: false, state: { error: cause instanceof Error ? cause.message : "command failed" } };
  }
}

const TAB_PATHS: Record<ViewTab, string> = {
  dashboard: "/",
  orders: "/orders",
  analytics: "/analytics",
  settings: "/settings",
};
const SUMMARY_LIMIT = 1500;
const RAW_ROW_LIMIT = 25;
const UPLOAD_LIMIT = 5;

interface ViewContext extends CommandContext {
  navigate: (path: string) => void;
  currentRoute: () => string;
}

type ViewToolHandler = (args: never, context: ViewContext) => Promise<Record<string, unknown>>;

async function navigateTo(args: { tab: ViewTab }, context: ViewContext): Promise<Record<string, unknown>> {
  const route = TAB_PATHS[args.tab];
  context.navigate(route);
  return { route };
}

async function setFilters(args: Filters & { apply?: boolean }, context: ViewContext): Promise<Record<string, unknown>> {
  const { apply, ...filters } = args;
  const cmd: UiCommand = {
    id: "view",
    kind: apply ? "apply" : "set_filters",
    ...(Object.keys(filters).length > 0 ? { filters } : {}),
  };
  const result = await runCommand(cmd, context);
  if (!result.ok) throw new Error(String(result.state.error ?? "set filters failed"));
  return result.state;
}

/** Keeps the summary under SUMMARY_LIMIT by dropping trailing rows. */
function fitSummary(base: Record<string, unknown>, rows: Array<Record<string, unknown>>): Record<string, unknown> {
  const compact = rows.map((row) => ({
    id: row.id,
    customer: row.customer,
    region: row.region,
    status: row.status,
    amount: row.amount,
  }));
  while (compact.length > 0 && JSON.stringify({ ...base, rows: compact }).length > SUMMARY_LIMIT) compact.pop();
  return { ...base, rows: compact };
}

async function getState(args: { detail: "summary" | "raw" }, context: ViewContext): Promise<Record<string, unknown>> {
  const { transport, queryClient, view } = context;
  const pageSize = args.detail === "raw" ? RAW_ROW_LIMIT : PREVIEW_PAGE_SIZE;
  const [page, totals] = await Promise.all([
    queryClient.fetchQuery(ordersQuery(transport, view.applied, { page: 1, pageSize })),
    queryClient.fetchQuery(statsQuery(transport, view.applied, "revenue")),
  ]);
  const uploads = await listUploads(transport);
  const base = {
    route: context.currentRoute(),
    filters: view.applied,
    draft: view.draft,
    kpis: { revenue: totals.total, orders: totals.count, matched: page.total },
    ...(uploads ? { uploads: uploads.slice(0, UPLOAD_LIMIT).map((upload) => ({ id: upload.id, name: upload.name, kind: upload.kind, size: upload.size })) } : {}),
  };
  if (args.detail === "raw") return { ...base, rows: page.rows.slice(0, RAW_ROW_LIMIT) };
  return fitSummary(base, page.rows);
}

async function clickAction(args: { action: "save_snapshot" | "server_recalc"; label?: string }, context: ViewContext): Promise<Record<string, unknown>> {
  if (args.action === "save_snapshot") {
    const { name, saved } = await saveSnapshot(context.transport, args.label);
    return { action: args.action, label: name, result: saved };
  }
  return { action: args.action, result: await serverRecalc(context.transport, context.view.applied) };
}

const VIEW_HANDLERS: Record<ViewToolName, ViewToolHandler> = {
  view_navigate: navigateTo,
  view_set_filters: setFilters,
  view_get_state: getState,
  view_click_action: clickAction,
};

async function runViewTool(tool: string, args: Record<string, unknown>, context: ViewContext): Promise<Record<string, unknown>> {
  if (!Object.hasOwn(VIEW_HANDLERS, tool)) throw new Error(`unknown view tool: ${tool}`);
  const name = tool as ViewToolName;
  const parsed = VIEW_TOOL_INPUT_SCHEMAS[name].safeParse(args);
  if (!parsed.success) throw new Error(`invalid arguments for ${tool}: ${parsed.error.issues.map((issue) => issue.message).join("; ")}`);
  return VIEW_HANDLERS[name](parsed.data as never, context);
}

/** Receives set_filters / apply and view tool calls from the host and answers with the resulting state. */
export function CommandBridge() {
  const transport = useTransport();
  const queryClient = useQueryClient();
  const view = useView();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const latest = useRef({ view, route: pathname });
  useEffect(() => {
    latest.current = { view, route: pathname };
  }, [view, pathname]);

  useEffect(
    () => transport.onCommand((cmd) => runCommand(cmd, { transport, queryClient, view: latest.current.view })),
    [transport, queryClient],
  );
  useEffect(
    () =>
      transport.onViewCall((tool, args) =>
        runViewTool(tool, args, { transport, queryClient, navigate, view: latest.current.view, currentRoute: () => latest.current.route }),
      ),
    [transport, queryClient, navigate],
  );
  return null;
}
