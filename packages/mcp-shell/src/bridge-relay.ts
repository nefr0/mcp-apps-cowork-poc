import {
  APP_ONLY_TOOLS,
  Filters,
  MintUiTokenResult,
  OpenSalesConsoleInput,
  PollUiCommandsResult,
  TOOL_VISIBILITY,
  byteLength,
  eventFilters,
  makeEnvelope,
  type BridgeEnvelope,
  type BridgeMessage,
  type BridgePayload,
  type BridgeType,
  type StateEvent,
  type UiMode,
} from "@poc/shared/browser";

import { buildAttachContent, type MessageBlock, type MessageCaps } from "./attach";

export interface ToolResult {
  isError?: boolean | undefined;
  content?: Array<{ type: string; text?: string | undefined }> | undefined;
  structuredContent?: unknown;
}

/** The slice of the ext-apps `App` the relay uses. The real App satisfies it. */
export interface AppPort {
  callServerTool(params: { name: string; arguments?: Record<string, unknown> }): Promise<ToolResult>;
  sendMessage(params: { role: "user"; content: MessageBlock[] }): Promise<unknown>;
  updateModelContext(params: {
    content?: Array<{ type: "text"; text: string }>;
    structuredContent?: Record<string, unknown>;
  }): Promise<unknown>;
  openLink(params: { url: string }): Promise<unknown>;
  /** Host capabilities from the `ui/initialize` handshake; undefined before connect. */
  getHostCapabilities(): HostCaps | undefined;
  getHostVersion?(): unknown;
}

/** The parts of the host capabilities the shell reads and logs. */
export interface HostCaps {
  message?: MessageCaps | undefined;
  updateModelContext?: object | undefined;
  sandbox?: unknown;
}

export interface ShellStatus {
  stage: string;
  mode: UiMode;
  state: "pending" | "ready" | "failed";
  error?: string | undefined;
}

export interface RelayDeps {
  app: AppPort;
  /** Sends one envelope to the website (iframe postMessage or in-process channel). */
  postToWeb(message: BridgeEnvelope): void;
  now(): number;
  onStatus?(status: ShellStatus): void;
}

export interface RelayOptions {
  viewId: string;
  ancestorOrigins?: readonly string[];
  inputGraceMs?: number;
  helloTimeoutMs?: number;
  batchMs?: number;
  contextDebounceMs?: number;
  pollWaitMs?: number;
  pollBackoffMs?: number;
  /** An empty poll answered faster than this is paced to avoid a hot loop. */
  pollMinGapMs?: number;
}

const CONTEXT_MAX_BYTES = 1500;
const RECENT_EVENTS_MAX = 20;
const VIEW_READY_WAIT_MS = 10_000;
const VIEW_CALL_TIMEOUT_MS = 30_000;
const ELLIPSIS = "…";
const SNAPSHOT_KINDS = ["fetch", "calc", "action"] as const;
const RELAYABLE_TOOLS: ReadonlySet<string> = new Set(
  Object.entries(TOOL_VISIBILITY)
    .filter(([name, visibility]) => visibility.includes("app") && !(APP_ONLY_TOOLS as readonly string[]).includes(name))
    .map(([name]) => name),
);

/** Outcome of one model-facing view tool call. `error` is "view_not_ready", "timeout", "stopped" or the website's message. */
export interface ViewCallOutcome {
  ok: boolean;
  result?: Record<string, unknown> | undefined;
  error?: string | undefined;
}

interface PendingViewCall {
  tool: string;
  timer: Ready;
  resolve(outcome: ViewCallOutcome): void;
}

interface HostReport {
  message: string[];
  updateModelContext: string[];
  sandbox?: unknown;
  version?: unknown;
}

type WebPayload<T extends BridgeType> = BridgePayload<T>;
type Ready = ReturnType<typeof setTimeout>;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function firstText(result: ToolResult): string | undefined {
  return result.content?.find((item) => item.type === "text" && typeof item.text === "string")?.text;
}

/** Structured content, else JSON text, else raw text. Never throws. */
export function readToolPayload(result: ToolResult): unknown {
  if (result.structuredContent !== undefined) return result.structuredContent;
  const text = firstText(result);
  if (text === undefined) return result.content;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function truncateBytes(text: string, maxBytes: number): string {
  if (byteLength(text) <= maxBytes) return text;
  let cut = text.slice(0, Math.max(0, text.length - 1));
  while (cut.length > 0 && byteLength(cut) + byteLength(ELLIPSIS) > maxBytes) cut = cut.slice(0, -1);
  return cut + ELLIPSIS;
}

function isHttpUrl(raw: string): boolean {
  try {
    const protocol = new URL(raw).protocol;
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

export class BridgeRelay {
  private openId: string | undefined;
  private mode: UiMode = "iframe";
  /** Applied filters: what queries and the page use. Mirrors web ViewProvider `applied`. */
  private filters: Filters = {};
  /** Filters typed in the UI but not applied yet. Mirrors web `draft`; applying makes both equal. */
  private draft: Filters = {};
  private stage = "starting";
  private state: ShellStatus["state"] = "pending";
  private lastError: string | undefined;

  private inputSeen = false;
  private resolveInput: () => void = () => {};
  private readonly inputPromise = new Promise<void>((resolve) => {
    this.resolveInput = resolve;
  });

  private helloSeen = false;
  private watchdog: Ready | undefined;
  private minting: Promise<void> | undefined;

  private readonly snapshot: Record<string, string> = {};
  private pending: StateEvent[] = [];
  private readonly recent: StateEvent[] = [];
  private readonly viewCalls = new Map<string, PendingViewCall>();
  private readonly readyWaiters = new Set<(ready: boolean) => void>();
  private flushTimer: Ready | undefined;
  private contextTimer: Ready | undefined;

  private stopped = false;
  private polling = false;
  private readonly sleepers = new Set<() => void>();

  constructor(
    private readonly deps: RelayDeps,
    private readonly options: RelayOptions,
  ) {}

  /** Tool arguments from `ontoolinput`. Safe to call before or after `start`. */
  setToolInput(args: Record<string, unknown> | undefined): void {
    const parsed = OpenSalesConsoleInput.safeParse(args ?? {});
    if (parsed.success) {
      this.openId = parsed.data.open_id;
      this.mode = parsed.data.mode ?? "iframe";
      this.setApplied(parsed.data.filters ?? {});
    } else {
      this.fail("shell_ready", "bad_tool_input");
    }
    this.inputSeen = true;
    this.resolveInput();
  }

  /** Waits briefly for tool input, reports shell_ready, arms the hello watchdog. Returns the mode. */
  async start(): Promise<UiMode> {
    if (!this.inputSeen) await this.waitForInput();
    this.setStage("shell_ready");
    void this.report({
      status: "pending",
      stage: "shell_ready",
      ancestorOrigins: this.options.ancestorOrigins ? [...this.options.ancestorOrigins] : undefined,
      host: this.hostReport(),
    });
    const timeoutMs = this.options.helloTimeoutMs ?? 8000;
    this.watchdog = setTimeout(() => this.onWatchdog(), timeoutMs);
    return this.mode;
  }

  /** Entry for validated web-to-shell envelopes. Origin and source checks happen before this. */
  handle(message: BridgeMessage): void {
    switch (message.type) {
      case "hello":
        return this.guard(this.onHello());
      case "token:request":
        return this.guard(this.mintAndSend());
      case "ready":
        return this.onReady(message.payload);
      case "failed":
        return this.fail(message.payload.stage, message.payload.reason);
      case "state:event":
        return this.onStateEvent(message.payload);
      case "ui:prompt":
        return this.guard(this.onPrompt(message.payload));
      case "ui:tool":
        return this.guard(this.onTool(message.payload, message.id));
      case "ui:openLink":
        return this.guard(this.onOpenLink(message.payload));
      case "ui:attach":
        return this.guard(this.onAttach(message.payload));
      case "cmd:ack":
        return this.guard(this.onAck(message.payload));
      case "view:result":
        return this.onViewResult(message.payload, message.id);
      default:
        return;
    }
  }

  /** Reports a failure the shell itself detected (for example inline mount). */
  reportFailure(stage: string, reason: string): void {
    this.fail(stage, reason);
  }

  /** Stops loops and timers. Idempotent. */
  stop(): void {
    this.stopped = true;
    for (const timer of [this.watchdog, this.flushTimer, this.contextTimer]) clearTimeout(timer);
    this.watchdog = this.flushTimer = this.contextTimer = undefined;
    for (const wake of [...this.sleepers]) wake();
    for (const wake of [...this.readyWaiters]) wake(false);
    for (const [id, call] of [...this.viewCalls]) this.settleViewCall(id, call, { ok: false, error: "stopped" });
  }

  /** The last 20 website state events, oldest first. */
  recentEvents(): StateEvent[] {
    return [...this.recent];
  }

  /** Runs one view tool in the live website. Waits up to 10 s for the site to be ready. Never rejects. */
  async viewCall(tool: string, args: Record<string, unknown>, timeoutMs = VIEW_CALL_TIMEOUT_MS): Promise<ViewCallOutcome> {
    if (!(await this.waitReady(VIEW_READY_WAIT_MS))) return { ok: false, error: "view_not_ready" };
    const id = crypto.randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const call = this.viewCalls.get(id);
        if (call) this.settleViewCall(id, call, { ok: false, error: "timeout" });
      }, timeoutMs);
      this.viewCalls.set(id, { tool, timer, resolve });
      this.post("view:call", { tool, args }, id);
    });
  }

  private waitReady(timeoutMs: number): Promise<boolean> {
    if (this.state === "ready") return Promise.resolve(true);
    if (this.stopped) return Promise.resolve(false);
    return new Promise((resolve) => {
      const done = (ready: boolean) => {
        clearTimeout(timer);
        this.readyWaiters.delete(done);
        resolve(ready);
      };
      const timer = setTimeout(() => done(false), timeoutMs);
      this.readyWaiters.add(done);
    });
  }

  private settleViewCall(id: string, call: PendingViewCall, outcome: ViewCallOutcome): void {
    clearTimeout(call.timer);
    this.viewCalls.delete(id);
    call.resolve(outcome);
  }

  private onViewResult(payload: WebPayload<"view:result">, id: string | undefined): void {
    const call = id === undefined ? undefined : this.viewCalls.get(id);
    if (id === undefined || !call) return;
    this.settleViewCall(id, call, { ok: payload.ok, result: payload.result, error: payload.error });
    if (payload.ok && call.tool === "view_set_filters") this.adoptFilters(payload.result?.filters);
  }

  private adoptFilters(raw: unknown): void {
    const parsed = Filters.safeParse(raw);
    if (raw === undefined || !parsed.success) return;
    this.setApplied(parsed.data);
    this.scheduleContext();
  }

  /** Web applyFilters sets applied and draft together. */
  private setApplied(filters: Filters): void {
    this.filters = filters;
    this.draft = filters;
  }

  private waitForInput(): Promise<void> {
    const graceMs = this.options.inputGraceMs ?? 2000;
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, graceMs);
      void this.inputPromise.then(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  private emitStatus(): void {
    this.deps.onStatus?.({ stage: this.stage, mode: this.mode, state: this.state, error: this.lastError });
  }

  private setStage(stage: string, state: ShellStatus["state"] = "pending"): void {
    this.stage = stage;
    this.state = state;
    this.emitStatus();
  }

  private noteError(error: unknown): void {
    this.lastError = errorText(error);
    this.emitStatus();
  }

  private guard(work: Promise<void> | void): void {
    if (work) work.catch((error: unknown) => this.noteError(error));
  }

  private async callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const result = await this.deps.app.callServerTool({ name, arguments: args });
    if (result.isError) throw new Error(`${name}: ${firstText(result) ?? "tool error"}`);
    return result;
  }

  private async report(input: {
    status: "pending" | "ready" | "failed";
    stage: string;
    reason?: string;
    ancestorOrigins?: string[] | undefined;
    host?: HostReport | undefined;
  }): Promise<void> {
    const args: Record<string, unknown> = { viewId: this.options.viewId, ...input };
    if (this.openId !== undefined) args.open_id = this.openId;
    if (input.ancestorOrigins === undefined || input.ancestorOrigins.length === 0) delete args.ancestorOrigins;
    if (input.host === undefined) delete args.host;
    try {
      await this.callTool("report_ui_ready", args);
    } catch (error) {
      this.noteError(error);
    }
  }

  /** E9: which content modalities the host accepts. Undefined when the host reported nothing. */
  private hostReport(): HostReport | undefined {
    const caps = this.deps.app.getHostCapabilities();
    if (!caps) return undefined;
    return {
      message: Object.keys(caps.message ?? {}),
      updateModelContext: Object.keys(caps.updateModelContext ?? {}),
      sandbox: caps.sandbox,
      version: this.deps.app.getHostVersion?.(),
    };
  }

  private fail(stage: string, reason: string): void {
    this.setStage(stage, "failed");
    this.lastError = reason;
    this.emitStatus();
    void this.report({ status: "failed", stage, reason });
  }

  private onWatchdog(): void {
    this.watchdog = undefined;
    if (!this.helloSeen && !this.stopped) this.fail("site_loaded", `${this.mode}_no_hello`);
  }

  private post<T extends BridgeType>(type: T, payload: WebPayload<T>, envelopeId?: string): void {
    this.deps.postToWeb(makeEnvelope(type, payload, envelopeId));
  }

  private async onHello(): Promise<void> {
    this.helloSeen = true;
    clearTimeout(this.watchdog);
    this.watchdog = undefined;
    this.lastError = undefined;
    this.setStage("site_loaded");
    void this.report({ status: "pending", stage: "site_loaded" });
    this.post("init", { viewId: this.options.viewId, filters: this.filters, mode: this.mode });
    await this.mintAndSend();
  }

  private mintAndSend(): Promise<void> {
    this.minting ??= this.mintOnce().finally(() => {
      this.minting = undefined;
    });
    return this.minting;
  }

  private async mintOnce(): Promise<void> {
    try {
      const raw = await this.callTool("mint_ui_token", { viewId: this.options.viewId });
      const minted = MintUiTokenResult.parse(readToolPayload(raw));
      this.post("token", { jwt: minted.token, exp: minted.exp });
    } catch (error) {
      this.fail("site_loaded", "mint_failed");
      this.noteError(error);
    }
  }

  private onReady(payload: WebPayload<"ready">): void {
    this.setStage(payload.stage, "ready");
    void this.report({ status: "ready", stage: payload.stage });
    for (const wake of [...this.readyWaiters]) wake(true);
    this.startPolling();
  }

  private onStateEvent(payload: WebPayload<"state:event">): void {
    const event: StateEvent = { kind: payload.kind, summary: payload.summary, ts: payload.ts ?? this.deps.now() };
    this.pending.push(event);
    this.recent.push(event);
    if (this.recent.length > RECENT_EVENTS_MAX) this.recent.shift();
    this.snapshot[event.kind] = event.summary;
    this.trackFilters(event);
    this.flushTimer ??= setTimeout(() => this.guard(this.flush()), this.options.batchMs ?? 500);
    this.scheduleContext();
  }

  /** The web reports what the user applied (`filters`) or is editing (`draft`) in event bodies. */
  private trackFilters(event: StateEvent): void {
    if (event.kind !== "action") return;
    const { applied, draft } = eventFilters(event.summary);
    if (applied) this.filters = applied;
    if (draft) this.draft = draft;
  }

  /** Labels match the mcp-server state store: applied_filters drive queries, draft_filters are unapplied edits. */
  private currentSnapshot(): Record<string, unknown> {
    return { applied_filters: this.filters, draft_filters: this.draft, ...this.snapshot };
  }

  private async flush(): Promise<void> {
    this.flushTimer = undefined;
    const events = this.pending;
    this.pending = [];
    if (events.length === 0) return;
    await this.callTool("sync_ui_state", { viewId: this.options.viewId, snapshot: this.currentSnapshot(), events });
  }

  /** Syncs batched events before an ack, so the tool result and get_ui_state agree. */
  private async flushNow(): Promise<void> {
    clearTimeout(this.flushTimer);
    try {
      await this.flush();
    } catch (error) {
      this.noteError(error);
    }
  }

  private scheduleContext(): void {
    clearTimeout(this.contextTimer);
    const delayMs = this.options.contextDebounceMs ?? 800;
    this.contextTimer = setTimeout(() => this.guard(this.pushContext()), delayMs);
  }

  private contextText(): string {
    const lines = ["Sales console UI state.", `applied filters: ${JSON.stringify(this.filters)}`];
    if (JSON.stringify(this.draft) !== JSON.stringify(this.filters)) lines.push(`draft filters (not applied): ${JSON.stringify(this.draft)}`);
    for (const kind of SNAPSHOT_KINDS) {
      const summary = this.snapshot[kind];
      if (summary !== undefined) lines.push(`last ${kind}: ${summary}`);
    }
    return truncateBytes(lines.join("\n"), CONTEXT_MAX_BYTES);
  }

  private async pushContext(): Promise<void> {
    this.contextTimer = undefined;
    await this.deps.app.updateModelContext({
      content: [{ type: "text", text: this.contextText() }],
      structuredContent: this.currentSnapshot(),
    });
  }

  private async onPrompt(payload: WebPayload<"ui:prompt">): Promise<void> {
    await this.deps.app.sendMessage({ role: "user", content: [{ type: "text", text: payload.text }] });
  }

  private async onAttach(payload: WebPayload<"ui:attach">): Promise<void> {
    const caps = this.deps.app.getHostCapabilities()?.message;
    await this.deps.app.sendMessage({ role: "user", content: buildAttachContent(caps, payload) });
  }

  private async onTool(payload: WebPayload<"ui:tool">, requestId: string | undefined): Promise<void> {
    const { name } = payload;
    if (!RELAYABLE_TOOLS.has(name)) {
      this.post("tool:result", { name, ok: false, error: "tool_not_allowed" }, requestId);
      return;
    }
    try {
      const raw = await this.deps.app.callServerTool({ name, arguments: payload.args });
      const succeeded = raw.isError !== true;
      this.post("tool:result", { name, ok: succeeded, result: readToolPayload(raw) }, requestId);
    } catch (error) {
      this.post("tool:result", { name, ok: false, error: errorText(error) }, requestId);
    }
  }

  private async onOpenLink(payload: WebPayload<"ui:openLink">): Promise<void> {
    if (!isHttpUrl(payload.url)) throw new Error("openLink: only http(s) urls");
    await this.deps.app.openLink({ url: payload.url });
  }

  private async onAck(payload: WebPayload<"cmd:ack">): Promise<void> {
    this.adoptFilters(payload.state.filters);
    await this.flushNow();
    await this.callTool("ack_ui_command", {
      viewId: this.options.viewId,
      command_id: payload.command_id,
      ok: payload.ok,
      state: payload.state,
    });
  }

  private startPolling(): void {
    if (this.polling || this.stopped) return;
    this.polling = true;
    void this.pollLoop();
  }

  private sleep(delayMs: number): Promise<void> {
    return new Promise((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        this.sleepers.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, delayMs);
      this.sleepers.add(wake);
    });
  }

  private async pollLoop(): Promise<void> {
    const backoffMs = this.options.pollBackoffMs ?? 2000;
    const minGapMs = this.options.pollMinGapMs ?? 250;
    while (!this.stopped) {
      const startedAt = this.deps.now();
      try {
        const commands = await this.pollOnce();
        if (this.stopped) break;
        for (const command of commands) this.post("cmd", command);
        if (commands.length === 0 && this.deps.now() - startedAt < minGapMs) await this.sleep(minGapMs);
      } catch (error) {
        this.noteError(error);
        await this.sleep(backoffMs);
      }
    }
    this.polling = false;
  }

  private async pollOnce(): Promise<WebPayload<"cmd">[]> {
    const raw = await this.callTool("poll_ui_commands", {
      viewId: this.options.viewId,
      wait_ms: this.options.pollWaitMs ?? 20000,
    });
    const parsed = PollUiCommandsResult.safeParse(readToolPayload(raw));
    if (!parsed.success) throw new Error("poll_ui_commands: bad result");
    for (const command of parsed.data.commands) {
      // Both kinds merge their filters into the view; apply alone promotes the draft (web CommandBridge does the same).
      if (command.filters) this.setApplied({ ...this.filters, ...command.filters });
      else if (command.kind === "apply") this.setApplied(this.draft);
    }
    return parsed.data.commands;
  }
}
