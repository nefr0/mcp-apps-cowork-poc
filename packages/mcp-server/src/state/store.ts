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

interface SavedSnapshot {
  id: string;
  label: string;
  summary: string;
}

interface SubState {
  currentViewId: string | undefined;
  snapshots: Map<string, UiStateRecord>;
  events: StateEvent[];
  saved: SavedSnapshot[];
  snapshotCount: number;
}

function emptySub(): SubState {
  return { currentViewId: undefined, snapshots: new Map(), events: [], saved: [], snapshotCount: 0 };
}

function stateFor(subs: Map<string, SubState>, sub: string): SubState {
  let state = subs.get(sub);
  if (!state) {
    state = emptySub();
    subs.set(sub, state);
  }
  return state;
}

function currentSnapshot(state: SubState): UiStateRecord | undefined {
  return state.currentViewId === undefined ? undefined : state.snapshots.get(state.currentViewId);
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

  function currentFilters(sub: string): Filters {
    const state = subs.get(sub);
    const snapshot = state ? currentSnapshot(state) : undefined;
    const parsed = Filters.safeParse(snapshot?.filters);
    return parsed.success ? parsed.data : {};
  }

  return {
    sync(sub: string, input: SyncUiStateInput): void {
      const state = stateFor(subs, sub);
      state.currentViewId = input.viewId;
      state.snapshots.set(input.viewId, input.snapshot);
      for (const event of input.events) appendEvent(state.events, event);
    },

    query(sub: string, input: GetUiStateInput): GetUiStateResult {
      const state = subs.get(sub) ?? emptySub();
      const result: GetUiStateResult = { status: "ok", filters: currentFilters(sub) };
      if (input.source !== "user") result.backend = selectEvents(state.events, isBackend, input);
      if (input.source !== "backend") result.user = selectEvents(state.events, isUser, input);
      const snapshot = currentSnapshot(state);
      if (snapshot) result.snapshot = snapshot;
      return result;
    },

    currentFilters,

    saveSnapshot(sub: string, input: SaveSnapshotInput): SaveSnapshotResult {
      const state = stateFor(subs, sub);
      state.snapshotCount += 1;
      const snapshotId = `snap_${state.snapshotCount}`;
      const summary = summarize(SNAPSHOT_KIND, { label: input.label, snapshot: currentSnapshot(state) ?? {} });
      state.saved.push({ id: snapshotId, label: input.label, summary });
      return { status: "ok", id: snapshotId, summary };
    },
  };
}
