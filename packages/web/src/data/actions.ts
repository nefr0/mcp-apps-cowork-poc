import { summarize } from "@poc/shared/browser";

/** Summary line for a user action event. */
export function summarizeAction(action: string, details: Record<string, unknown> = {}): string {
  return summarize("action", { action, ...details });
}
