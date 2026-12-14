import type { App } from "@modelcontextprotocol/ext-apps";
import { VIEW_TOOL_INPUT_SCHEMAS, VIEW_TOOL_NAMES, type StateEvent, type ViewToolName } from "@poc/shared/browser";
import type { ViewCallOutcome } from "./bridge-relay";

/** The slice of the relay the view tools use. */
export interface ViewRelay {
  viewCall(tool: string, args: Record<string, unknown>): Promise<ViewCallOutcome>;
  recentEvents(): StateEvent[];
}

export interface ViewDisplay {
  readonly mode: string | undefined;
}

interface ToolText {
  [key: string]: unknown;
  isError?: boolean;
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
}

const LIVE_UI = "Acts on the live sales console on screen right now, the same UI the user is looking at.";

const TOOL_INFO: Record<ViewToolName, { title: string; description: string; readOnly: boolean }> = {
  view_navigate: {
    title: "Go to a tab",
    description: `${LIVE_UI} Switches the visible tab: dashboard, orders, analytics or settings.`,
    readOnly: false,
  },
  view_set_filters: {
    title: "Set filters on screen",
    description:
      `${LIVE_UI} Sets the filter controls and, with apply true, applies them so tables and KPIs update immediately. ` +
      "When this tool is listed, prefer it over the server tool set_ui_filters, which only queues a command for the UI to poll.",
    readOnly: false,
  },
  view_get_state: {
    title: "Read what is on screen",
    description:
      `${LIVE_UI} Returns what is on screen now: current tab, applied filters, unapplied draft filters, KPIs, the first order rows, ` +
      "the display mode and the last UI events. detail summary is compact, raw returns up to 25 rows. " +
      "Use this for the current screen. The server tool get_ui_state is history, not the live screen.",
    readOnly: true,
  },
  view_click_action: {
    title: "Click an action button",
    description:
      `${LIVE_UI} Presses an action button: save_snapshot saves the current view under an optional label, ` +
      "server_recalc recalculates revenue on the server for the applied filters.",
    readOnly: false,
  },
};

function asResult(payload: Record<string, unknown>, isError = false): ToolText {
  const result: ToolText = { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload };
  if (isError) result.isError = true;
  return result;
}

function failure(error: string): ToolText {
  if (error === "timeout") return asResult({ error, note: "action may have happened" }, true);
  return asResult({ error }, true);
}

export async function runViewTool(
  name: ViewToolName,
  args: Record<string, unknown>,
  relay: ViewRelay,
  display: ViewDisplay,
): Promise<ToolText> {
  const outcome = await relay.viewCall(name, args);
  if (!outcome.ok) return failure(outcome.error ?? "view_call_failed");
  const result = outcome.result ?? {};
  if (name !== "view_get_state") return asResult(result);
  return asResult({ ...result, display_mode: display.mode ?? "unknown", recent_events: relay.recentEvents() });
}

/** Registers the four model-facing view tools. Call before `app.connect()` so the host lists them. */
export function registerViewTools(app: Pick<App, "registerTool">, relay: ViewRelay, display: ViewDisplay): void {
  for (const name of VIEW_TOOL_NAMES) {
    const info = TOOL_INFO[name];
    app.registerTool(
      name,
      {
        title: info.title,
        description: info.description,
        inputSchema: VIEW_TOOL_INPUT_SCHEMAS[name],
        annotations: { readOnlyHint: info.readOnly },
      },
      (args: unknown) => runViewTool(name, args as Record<string, unknown>, relay, display),
    );
  }
}
