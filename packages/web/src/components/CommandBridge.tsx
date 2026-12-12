import type { CommandResult, Filters, Transport, UiCommand } from "@poc/shared";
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

/** set_filters merges into the applied set; apply promotes the draft and tells the server. */
async function execute(cmd: UiCommand, context: CommandContext): Promise<Record<string, unknown>> {
  const { view, transport } = context;
  if (cmd.kind === "set_filters") {
    const filters = view.applyFilters({ ...view.applied, ...cmd.filters });
    return stateSummary(context, filters);
  }
  const filters = view.applyFilters();
  const scenario = await postApply(transport, filters);
  return { ...(await stateSummary(context, filters)), scenario: scenario.status };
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
