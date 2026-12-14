import type {
  AckUiCommandInput,
  EnqueueResult,
  OpenOptions,
  ReportUiReadyInput,
  UiCommand,
  UiCoordinator,
  UiStatus,
} from "@poc/shared";

/** Schedules `callback` after `ms`; returns a cancel function. */
export type SetTimer = (callback: () => void, delayMs: number) => () => void;

export interface CoordinatorOptions {
  now?: () => number;
  setTimer?: SetTimer;
}

export const POLL_WAIT_CAP_MS = 25_000;
export const VIEW_IDLE_TTL_MS = 30 * 60 * 1000;

const INTERMEDIATE_STAGES = new Set(["shell_ready", "site_loaded", "authed"]);

interface ViewRecord {
  viewId: string;
  openId: string | undefined;
  status: "ready" | "failed" | "pending";
  stage: string;
  reason: string | undefined;
  updatedAt: number;
  lastSeen: number;
  queue: UiCommand[];
  poller: ((commands: UiCommand[]) => void) | undefined;
}

interface Waiter {
  startedAt: number;
  openId: string | undefined;
  settle: (result: UiStatus) => void;
}

interface PendingCommand {
  viewId: string;
  settle: (result: EnqueueResult) => void;
}

interface SubState {
  views: Map<string, ViewRecord>;
  activeViewId: string | undefined;
  opens: Waiter[];
  statusWaiters: Waiter[];
  commands: Map<string, PendingCommand>;
}

const defaultSetTimer: SetTimer = (callback, delayMs) => {
  const handle = setTimeout(callback, delayMs);
  return () => clearTimeout(handle);
};

function isFinal(input: ReportUiReadyInput): boolean {
  if (input.status === "pending") return false;
  return input.status === "failed" || !INTERMEDIATE_STAGES.has(input.stage);
}

function recordToStatus(record: ViewRecord, waitedMs: number): UiStatus {
  const status = record.status === "pending" ? "unconfirmed" : record.status;
  const result: UiStatus = { status, stage: record.stage, viewId: record.viewId, waited_ms: waitedMs };
  if (record.reason !== undefined) result.reason = record.reason;
  return result;
}

function removeItem<T>(list: T[], item: T): void {
  const index = list.indexOf(item);
  if (index >= 0) list.splice(index, 1);
}

function noViewStatus(waitedMs: number): UiStatus {
  return { status: "unconfirmed", stage: "no_view", viewId: "", waited_ms: waitedMs };
}

function newView(viewId: string, timestamp: number): ViewRecord {
  return {
    viewId,
    openId: undefined,
    status: "pending",
    stage: "pending",
    reason: undefined,
    updatedAt: timestamp,
    lastSeen: timestamp,
    queue: [],
    poller: undefined,
  };
}

function latestView(state: SubState, since = Number.NEGATIVE_INFINITY): ViewRecord | undefined {
  let latest: ViewRecord | undefined;
  for (const view of state.views.values()) {
    if (view.updatedAt < since) continue;
    if (!latest || view.updatedAt >= latest.updatedAt) latest = view;
  }
  return latest;
}

function viewByOpenId(state: SubState, openId: string): ViewRecord | undefined {
  for (const view of state.views.values()) {
    if (view.openId === openId) return view;
  }
  return undefined;
}

/** Open correlated by open_id, else the newest open without one. */
function pickOpen(state: SubState, openId: string | undefined): Waiter | undefined {
  if (openId !== undefined) {
    const match = state.opens.find((waiter) => waiter.openId === openId);
    if (match) return match;
  }
  for (let index = state.opens.length - 1; index >= 0; index -= 1) {
    const waiter = state.opens[index];
    if (waiter && (openId === undefined || waiter.openId === undefined)) return waiter;
  }
  return undefined;
}

function flushPoller(view: ViewRecord): void {
  if (!view.poller) return;
  view.poller(view.queue.splice(0));
}

class Coordinator implements UiCoordinator {
  private readonly subs = new Map<string, SubState>();
  private commandSeq = 0;

  constructor(
    private readonly now: () => number,
    private readonly setTimer: SetTimer,
  ) {}

  open(sub: string, options: OpenOptions, waitMs: number): Promise<UiStatus> {
    const state = this.subState(sub);
    const openId = options.open_id;
    const early = openId === undefined ? undefined : viewByOpenId(state, openId);
    if (early && early.status !== "pending") return Promise.resolve(recordToStatus(early, 0));
    return this.wait(state.opens, openId, waitMs, (waiter, waitedMs) => {
      const view = waiter.openId === undefined ? latestView(state, waiter.startedAt) : viewByOpenId(state, waiter.openId);
      const stage = view?.stage ?? "pending";
      return { status: "unconfirmed", stage, viewId: view?.viewId ?? "", waited_ms: waitedMs };
    });
  }

  status(sub: string, waitMs: number): Promise<UiStatus> {
    const state = this.subState(sub);
    const latest = latestView(state);
    const settled = latest !== undefined && latest.status !== "pending";
    if (settled || waitMs <= 0) return Promise.resolve(latest ? recordToStatus(latest, 0) : noViewStatus(0));
    return this.wait(state.statusWaiters, undefined, waitMs, (_waiter, waitedMs) => {
      const view = latestView(state);
      return view ? recordToStatus(view, waitedMs) : noViewStatus(waitedMs);
    });
  }

  reportReady(sub: string, input: ReportUiReadyInput): void {
    const state = this.subState(sub);
    const view = this.touchView(state, input.viewId);
    if (input.open_id !== undefined) view.openId = input.open_id;
    view.stage = input.stage;
    view.reason = input.reason;
    view.updatedAt = this.now();
    if (!isFinal(input)) {
      view.status = "pending";
      return;
    }
    view.status = input.status === "failed" ? "failed" : "ready";
    if (input.status === "ready") state.activeViewId = input.viewId;
    this.settleWaiters(state, view);
  }

  enqueue(sub: string, cmd: Omit<UiCommand, "id">, timeoutMs: number): Promise<EnqueueResult> {
    const state = this.subState(sub);
    const viewId = state.activeViewId;
    const view = viewId === undefined ? undefined : state.views.get(viewId);
    if (!view) return Promise.resolve({ status: "no_active_view" });
    this.commandSeq += 1;
    const command: UiCommand = { ...cmd, id: `cmd-${this.commandSeq}` };
    return new Promise<EnqueueResult>((resolve) => {
      const cancel = this.setTimer(() => {
        state.commands.delete(command.id);
        removeItem(view.queue, command);
        resolve({ status: "timeout" });
      }, timeoutMs);
      state.commands.set(command.id, {
        viewId: view.viewId,
        settle: (result) => {
          cancel();
          state.commands.delete(command.id);
          resolve(result);
        },
      });
      view.queue.push(command);
      flushPoller(view);
    });
  }

  poll(sub: string, viewId: string, waitMs: number): Promise<UiCommand[]> {
    const state = this.subState(sub);
    const view = this.touchView(state, viewId);
    view.poller?.([]);
    if (view.queue.length > 0) return Promise.resolve(view.queue.splice(0));
    const capped = Math.min(Math.max(waitMs, 0), POLL_WAIT_CAP_MS);
    if (capped === 0) return Promise.resolve([]);
    return new Promise<UiCommand[]>((resolve) => {
      const deliver = (commands: UiCommand[]): void => {
        cancel();
        if (view.poller === deliver) view.poller = undefined;
        view.lastSeen = this.now();
        resolve(commands);
      };
      const cancel = this.setTimer(() => deliver([]), capped);
      view.poller = deliver;
    });
  }

  ack(sub: string, input: AckUiCommandInput): void {
    const state = this.subState(sub);
    const pending = state.commands.get(input.command_id);
    if (!pending || pending.viewId !== input.viewId) return;
    this.touchView(state, input.viewId);
    const error = input.state.error;
    if (input.ok) pending.settle({ status: "applied", state: input.state });
    else pending.settle({ status: "failed", state: input.state, message: typeof error === "string" ? error : "view rejected the command" });
  }

  activeViewId(sub: string): string | undefined {
    const state = this.subs.get(sub);
    if (!state) return undefined;
    this.sweep(state);
    return state.activeViewId;
  }

  private subState(sub: string): SubState {
    let state = this.subs.get(sub);
    if (!state) {
      state = { views: new Map(), activeViewId: undefined, opens: [], statusWaiters: [], commands: new Map() };
      this.subs.set(sub, state);
    }
    this.sweep(state);
    return state;
  }

  /** Drops views idle past the TTL; a view with a parked poll is not idle. */
  private sweep(state: SubState): void {
    const cutoff = this.now() - VIEW_IDLE_TTL_MS;
    for (const [viewId, view] of state.views) {
      if (view.lastSeen > cutoff || view.poller) continue;
      state.views.delete(viewId);
      if (state.activeViewId === viewId) state.activeViewId = undefined;
    }
  }

  private touchView(state: SubState, viewId: string): ViewRecord {
    let view = state.views.get(viewId);
    if (!view) {
      view = newView(viewId, this.now());
      state.views.set(viewId, view);
    }
    view.lastSeen = this.now();
    return view;
  }

  private settleWaiters(state: SubState, view: ViewRecord): void {
    const opener = pickOpen(state, view.openId);
    opener?.settle(recordToStatus(view, this.now() - opener.startedAt));
    for (const waiter of [...state.statusWaiters]) {
      waiter.settle(recordToStatus(view, this.now() - waiter.startedAt));
    }
  }

  /** Parks a waiter in `list`; it settles via `waiter.settle` or with `onTimeout` after `waitMs`. */
  private wait(
    list: Waiter[],
    openId: string | undefined,
    waitMs: number,
    onTimeout: (waiter: Waiter, waitedMs: number) => UiStatus,
  ): Promise<UiStatus> {
    return new Promise((resolve) => {
      const waiter: Waiter = { startedAt: this.now(), openId, settle: () => undefined };
      const cancel = this.setTimer(() => {
        removeItem(list, waiter);
        resolve(onTimeout(waiter, this.now() - waiter.startedAt));
      }, waitMs);
      waiter.settle = (result) => {
        cancel();
        removeItem(list, waiter);
        resolve(result);
      };
      list.push(waiter);
    });
  }
}

export function createCoordinator(options: CoordinatorOptions = {}): UiCoordinator {
  return new Coordinator(options.now ?? (() => Date.now()), options.setTimer ?? defaultSetTimer);
}
