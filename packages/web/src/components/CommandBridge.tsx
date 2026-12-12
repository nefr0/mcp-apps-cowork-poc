import type { CommandResult, Filters, Transport, UiCommand } from "@poc/shared/browser";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useTransport } from "../context/transport";
import { useView } from "../context/view";
import { summarizeAction } from "../data/actions";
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
    context.transport.emit({ kind: "action", summary: summarizeAction(`command_${cmd.kind}`, state) });
    return { ok: true, state };
  } catch (cause) {
    return { ok: false, state: { error: cause instanceof Error ? cause.message : "command failed" } };
  }
}

/** Receives set_filters / apply from the host and answers with the resulting state. */
export function CommandBridge() {
  const transport = useTransport();
  const queryClient = useQueryClient();
  const view = useView();
  const latest = useRef(view);
  useEffect(() => {
    latest.current = view;
  }, [view]);

  useEffect(
    () => transport.onCommand((cmd) => runCommand(cmd, { transport, queryClient, view: latest.current })),
    [transport, queryClient],
  );
  return null;
}
