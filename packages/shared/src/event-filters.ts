import { Filters } from "./schemas";

export interface EventFilters {
  /** Filters the view reports as applied (`filters` in the event body). */
  applied?: Filters;
  /** Unapplied draft filters (`draft` in the event body). */
  draft?: Filters;
}

function parseFilters(value: unknown): Filters | undefined {
  const parsed = Filters.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** Event summaries are `<kind> <json>`. Reads the applied and draft filters the view put in the JSON body. */
export function eventFilters(summary: string): EventFilters {
  const start = summary.indexOf("{");
  if (start < 0) return {};
  try {
    const body: unknown = JSON.parse(summary.slice(start));
    if (typeof body !== "object" || body === null) return {};
    const { filters, draft } = body as { filters?: unknown; draft?: unknown };
    const result: EventFilters = {};
    const applied = parseFilters(filters);
    const drafted = parseFilters(draft);
    if (applied) result.applied = applied;
    if (drafted) result.draft = drafted;
    return result;
  } catch {
    return {};
  }
}
