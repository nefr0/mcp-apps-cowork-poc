import {
  Filters,
  summarize,
  type GetUiStateInput,
  type GetUiStateResult,
  type SaveSnapshotInput,
  type SaveSnapshotResult,
  type StateEvent,
  type SyncUiStateInput,
  type UiStateRecord,
  type UiStateStore,
} from "@poc/shared";

const RING_CAPACITY = 200;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const SNAPSHOT_KIND = "calc";
const MAX_VIEWS = 5;

interface SavedSnapshot {
  id: string;
  label: string;
  summary: string;
}

/** One view's synced data. State never leaks between views: a new viewId starts empty. */
interface ViewData {
  snapshot: UiStateRecord | undefined;
  events: StateEvent[];
}

interface SubState {
  /** Most recently synced viewId; the active view when the coordinator has none. */
  latestViewId: string | undefined;
  views: Map<string, ViewData>;
  saved: SavedSnapshot[];
  snapshotCount: number;
}

function emptySub(): SubState {
  return { latestViewId: undefined, views: new Map(), saved: [], snapshotCount: 0 };
}

function stateFor(subs: Map<string, SubState>, sub: string): SubState {
  let state = subs.get(sub);
  if (!state) {
    state = emptySub();
    subs.set(sub, state);
  }
  return state;
}

function viewFor(state: SubState, viewId: string): ViewData {
  let view = state.views.get(viewId);
  if (!view) {
    view = { snapshot: undefined, events: [] };
    state.views.set(viewId, view);
    // Map keeps insertion order: drop the oldest views beyond the cap.
    for (const stale of [...state.views.keys()].slice(0, Math.max(0, state.views.size - MAX_VIEWS))) state.views.delete(stale);
  }
  return view;
}

/** Active view: the coordinator's ready view, else the latest synced one. Unsynced active view is empty. */
function activeView(state: SubState | undefined, activeViewId: string | undefined): ViewData | undefined {
  const viewId = activeViewId ?? state?.latestViewId;
  return viewId === undefined ? undefined : state?.views.get(viewId);
}

function parseFilters(value: unknown): Filters | undefined {
  const parsed = Filters.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** Event summaries are `<kind> <json>`; filters inside them are what the view applied. */
function eventFilters(event: StateEvent): Filters | undefined {
  const start = event.summary.indexOf("{");
  if (start < 0) return undefined;
  try {
    const body: unknown = JSON.parse(event.summary.slice(start));
    return typeof body === "object" && body !== null ? parseFilters((body as { filters?: unknown }).filters) : undefined;
  } catch {
    return undefined;
  }
}

/** Applied filters: what the view last reported in an event, else the snapshot's filters. Never the draft. */
function appliedFilters(view: ViewData | undefined): Filters {
  if (!view) return {};
  for (let index = view.events.length - 1; index >= 0; index -= 1) {
    const found = eventFilters(view.events[index] as StateEvent);
    if (found) return found;
  }
  return parseFilters(view.snapshot?.filters) ?? {};
}

function labelledSnapshot(viewId: string | undefined, view: ViewData | undefined): UiStateRecord | undefined {
  if (!view?.snapshot) return undefined;
  const { filters: _snapshotFilters, draft_filters: draft, ...rest } = view.snapshot;
  const label: UiStateRecord = { ...rest, view_id: viewId, applied_filters: appliedFilters(view) };
  const draftFilters = parseFilters(draft);
  if (draftFilters) label.draft_filters = draftFilters;
  else label.draft_note = "draft filters not reported; applied_filters are what queries and the page use";
  return label;
}

function isBackend(event: StateEvent): boolean {
  return event.kind === "fetch" || event.kind === "calc";
}

function isUser(event: StateEvent): boolean {
  return event.kind === "action";
}

function appendEvent(events: StateEvent[], event: StateEvent): void {
  events.push({ ...event });
  if (events.length > RING_CAPACITY) events.splice(0, events.length - RING_CAPACITY);
}

function renderEvent(event: StateEvent, detail: GetUiStateInput["detail"]): StateEvent {
  return detail === "raw" ? { ...event } : { kind: event.kind, summary: event.summary, ts: event.ts };
}

function selectEvents(
  events: StateEvent[],
  matches: (event: StateEvent) => boolean,
  input: GetUiStateInput,
): StateEvent[] {
  const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  return events
    .filter((event) => matches(event) && (input.since === undefined || event.ts >= input.since))
    .slice(-limit)
    .reverse()
    .map((event) => renderEvent(event, input.detail));
}

export function createStateStore(): UiStateStore {
  const subs = new Map<string, SubState>();

  function currentFilters(sub: string, activeViewId?: string): Filters {
    const state = subs.get(sub);
    return appliedFilters(activeView(state, activeViewId));
  }

  return {
    sync(sub: string, input: SyncUiStateInput): void {
      const state = stateFor(subs, sub);
      state.latestViewId = input.viewId;
      const view = viewFor(state, input.viewId);
      view.snapshot = input.snapshot;
      for (const event of input.events) appendEvent(view.events, event);
    },

    query(sub: string, input: GetUiStateInput, activeViewId?: string): GetUiStateResult {
      const state = subs.get(sub);
      const viewId = activeViewId ?? state?.latestViewId;
      const view = activeView(state, activeViewId);
      const events = view?.events ?? [];
      const result: GetUiStateResult = { status: "ok", filters: appliedFilters(view) };
      if (input.source !== "user") result.backend = selectEvents(events, isBackend, input);
      if (input.source !== "backend") result.user = selectEvents(events, isUser, input);
      const snapshot = labelledSnapshot(viewId, view);
      if (snapshot) result.snapshot = snapshot;
      return result;
    },

    currentFilters,

    saveSnapshot(sub: string, input: SaveSnapshotInput, activeViewId?: string): SaveSnapshotResult {
      const state = stateFor(subs, sub);
      state.snapshotCount += 1;
      const snapshotId = `snap_${state.snapshotCount}`;
      const snapshot = labelledSnapshot(activeViewId ?? state.latestViewId, activeView(state, activeViewId));
      const summary = summarize(SNAPSHOT_KIND, { label: input.label, snapshot: snapshot ?? {} });
      state.saved.push({ id: snapshotId, label: input.label, summary });
      return { status: "ok", id: snapshotId, summary };
    },
  };
}
