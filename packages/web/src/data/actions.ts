import { summarize, type Filters, type Transport } from "@poc/shared/browser";

/** Summary line for a user action event. */
export function summarizeAction(action: string, details: Record<string, unknown> = {}): string {
  return summarize("action", { action, ...details });
}

/** Label typed by the user, or a timestamped default. */
export function snapshotName(label: string | undefined): string {
  return label?.trim() || `Snapshot ${new Date().toISOString().slice(0, 16).replace("T", " ")}`;
}

/** Saves a snapshot on the server and reports the action. Shared by the button and the view tool. */
export async function saveSnapshot(transport: Transport, label: string | undefined): Promise<{ name: string; saved: unknown }> {
  const name = snapshotName(label);
  const saved = await transport.callTool("save_snapshot", { label: name });
  transport.emit({ kind: "action", summary: summarizeAction("save_snapshot", { label: name }) });
  return { name, saved };
}

/** Asks the server to recalculate over the applied filters and reports the action. */
export async function serverRecalc(transport: Transport, applied: Filters): Promise<unknown> {
  const calculated = await transport.callTool("query_sales_data", { view: "calculated", use_ui_filters: true });
  transport.emit({ kind: "action", summary: summarizeAction("server_recalculation", { filters: applied }) });
  return calculated;
}
