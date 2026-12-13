import {
  BridgeMessage,
  LinkCreate,
  LinkPoll,
  makeEnvelope,
  parseEnvelope,
  type BridgeEnvelope,
  type BridgePayload,
  type CommandResult,
  type Stage,
  type StateEvent,
  type Transport,
  type TransportInit,
  type TransportMode,
  type UiCommand,
  type ViewCallHandler,
} from "@poc/shared/browser";

export interface Channel {
  send(envelope: BridgeEnvelope): void;
  /** Delivers validated, origin-checked messages from the shell. Returns unsubscribe. */
  onMessage(callback: (message: BridgeMessage) => void): () => void;
}

export interface BridgeOptions {
  mode: Extract<TransportMode, "iframe" | "inline">;
  webUrl: string;
  fetchFn?: typeof fetch;
  tokenWaitMs?: number;
  toolTimeoutMs?: number;
  linkPollMs?: number;
  linkMaxMs?: number;
}

export type BridgeTransport = Transport & { close(): void };

const REFRESH_LEAD_S = 60;
const MIN_REFRESH_MS = 5_000;
const MAX_TIMER_MS = 2 ** 31 - 1;
const EXPIRY_SLACK_S = 5;
const LINK_FALLBACK_EXP_S = 300;

/** iframe: window.postMessage to the shell origin; only that exact origin is accepted. */
export function createPostMessageChannel(
  shellOrigin: string,
  win: Window = window,
  target: Pick<Window, "postMessage"> = win.parent,
): Channel {
  return {
    send: (envelope) => target.postMessage(envelope, shellOrigin),
    onMessage(callback) {
      const listener = (event: MessageEvent) => {
        const message = parseEnvelope(event.data, event.origin, shellOrigin);
        if (message) callback(message);
      };
      win.addEventListener("message", listener);
      return () => win.removeEventListener("message", listener);
    },
  };
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(reason: Error): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface PendingTool {
  settle: Deferred<unknown>;
  timer: ReturnType<typeof setTimeout>;
}

interface QueuedViewCall {
  id: string | undefined;
  tool: string;
  args: Record<string, unknown>;
}

type CommandHandler = (cmd: UiCommand) => Promise<CommandResult>;
type MessageOf<T extends BridgeMessage["type"]> = Extract<BridgeMessage, { type: T }>;

class BridgeTransportImpl implements BridgeTransport {
  readonly mode: BridgeOptions["mode"];
  private readonly initGate = deferred<TransportInit>();
  private readonly fetchFn: typeof fetch;
  private readonly tools = new Map<string, PendingTool>();
  private readonly waiters: Array<Deferred<string>> = [];
  private readonly queued: UiCommand[] = [];
  private readonly queuedViewCalls: QueuedViewCall[] = [];
  private readonly unsubscribe: () => void;
  private handler: CommandHandler | undefined;
  private viewHandler: ViewCallHandler | undefined;
  private token: { jwt: string; exp: number } | undefined;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private fallbackTimer: ReturnType<typeof setTimeout> | undefined;
  private linkRunning = false;
  private closed = false;
  private toolCounter = 0;

  constructor(
    private readonly channel: Channel,
    private readonly options: BridgeOptions,
  ) {
    this.mode = options.mode;
    this.fetchFn = options.fetchFn ?? ((...args) => fetch(...args));
    this.unsubscribe = channel.onMessage((message) => this.dispatch(message));
    channel.send(makeEnvelope("hello", {}));
  }

  close(): void {
    this.closed = true;
    this.unsubscribe();
    clearTimeout(this.refreshTimer);
    clearTimeout(this.fallbackTimer);
    for (const pending of this.tools.values()) clearTimeout(pending.timer);
  }

  init(): Promise<TransportInit> {
    return this.initGate.promise;
  }

  async getToken(): Promise<string> {
    if (this.token && this.token.exp - nowSeconds() > EXPIRY_SLACK_S) return this.token.jwt;
    const waiter = deferred<string>();
    this.waiters.push(waiter);
    this.channel.send(makeEnvelope("token:request", {}));
    this.armFallback();
    return waiter.promise;
  }

  emit(event: Omit<StateEvent, "ts">): void {
    this.channel.send(makeEnvelope("state:event", { ...event, ts: Date.now() }));
  }

  onCommand(handler: CommandHandler): () => void {
    this.handler = handler;
    for (const cmd of this.queued.splice(0)) void this.runCommand(cmd);
    return () => {
      if (this.handler === handler) this.handler = undefined;
    };
  }

  onViewCall(handler: ViewCallHandler): () => void {
    this.viewHandler = handler;
    for (const call of this.queuedViewCalls.splice(0)) void this.runViewCall(call);
    return () => {
      if (this.viewHandler === handler) this.viewHandler = undefined;
    };
  }

  ready(stage: Stage): void {
    this.channel.send(makeEnvelope("ready", { stage }));
  }

  failed(stage: string, reason: string): void {
    this.channel.send(makeEnvelope("failed", { stage, reason }));
  }

  prompt(text: string): void {
    this.channel.send(makeEnvelope("ui:prompt", { text }));
  }

  openLink(url: string): void {
    this.channel.send(makeEnvelope("ui:openLink", { url }));
  }

  attach(payload: BridgePayload<"ui:attach">): void {
    this.channel.send(makeEnvelope("ui:attach", payload));
  }

  callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    const id = `tool-${++this.toolCounter}-${Date.now().toString(36)}`;
    const settle = deferred<unknown>();
    const timeoutMs = this.options.toolTimeoutMs ?? 30_000;
    const timer = setTimeout(() => {
      this.tools.delete(id);
      settle.reject(new Error(`tool ${name} timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    this.tools.set(id, { settle, timer });
    this.channel.send(makeEnvelope("ui:tool", { name, args }, id));
    return settle.promise;
  }

  private dispatch(message: BridgeMessage): void {
    switch (message.type) {
      case "init":
        this.initGate.resolve({ viewId: message.payload.viewId, filters: message.payload.filters });
        break;
      case "token":
        this.acceptToken(message.payload.jwt, message.payload.exp);
        break;
      case "cmd":
        this.acceptCommand(message.payload);
        break;
      case "tool:result":
        this.acceptToolResult(message);
        break;
      case "view:call":
        this.acceptViewCall({ id: message.id, ...message.payload });
        break;
      default:
        break;
    }
  }

  private acceptToolResult(message: MessageOf<"tool:result">): void {
    const pending = message.id ? this.tools.get(message.id) : undefined;
    if (!message.id || !pending) return;
    this.tools.delete(message.id);
    clearTimeout(pending.timer);
    if (message.payload.ok) pending.settle.resolve(message.payload.result);
    else pending.settle.reject(new Error(message.payload.error ?? `tool ${message.payload.name} failed`));
  }

  private acceptViewCall(call: QueuedViewCall): void {
    if (this.viewHandler) void this.runViewCall(call);
    else this.queuedViewCalls.push(call);
  }

  private async runViewCall(call: QueuedViewCall): Promise<void> {
    let payload: BridgePayload<"view:result">;
    try {
      payload = { ok: true, result: await this.viewHandler!(call.tool, call.args) };
    } catch (error) {
      payload = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    this.channel.send(makeEnvelope("view:result", payload, call.id));
  }

  private acceptCommand(cmd: UiCommand): void {
    if (this.handler) void this.runCommand(cmd);
    else this.queued.push(cmd);
  }

  private async runCommand(cmd: UiCommand): Promise<void> {
    let result: CommandResult;
    try {
      result = await this.handler!(cmd);
    } catch (error) {
      result = { ok: false, state: { error: error instanceof Error ? error.message : String(error) } };
    }
    this.channel.send(makeEnvelope("cmd:ack", { command_id: cmd.id, ok: result.ok, state: result.state }));
  }

  private acceptToken(jwt: string, exp: number): void {
    this.token = { jwt, exp };
    clearTimeout(this.fallbackTimer);
    this.fallbackTimer = undefined;
    for (const waiter of this.waiters.splice(0)) waiter.resolve(jwt);
    this.scheduleRefresh(exp);
  }

  private scheduleRefresh(exp: number): void {
    clearTimeout(this.refreshTimer);
    const leadMs = (exp - REFRESH_LEAD_S - nowSeconds()) * 1000;
    const delay = Math.min(Math.max(leadMs, MIN_REFRESH_MS), MAX_TIMER_MS);
    this.refreshTimer = setTimeout(() => {
      if (!this.closed) this.channel.send(makeEnvelope("token:request", {}));
    }, delay);
  }

  private armFallback(): void {
    if (this.fallbackTimer || this.linkRunning || this.closed) return;
    this.fallbackTimer = setTimeout(() => {
      this.fallbackTimer = undefined;
      void this.linkLogin();
    }, this.options.tokenWaitMs ?? 10_000);
  }

  /** Fallback when the shell never hands over a token: login in the default browser, poll for result. */
  private async linkLogin(): Promise<void> {
    if (this.linkRunning || this.closed) return;
    this.linkRunning = true;
    try {
      const code = await this.createLinkCode();
      this.openLink(`${this.options.webUrl}/auth/link?code=${encodeURIComponent(code)}`);
      const poll = await this.pollLink(code);
      if (poll) this.acceptToken(poll.token, poll.exp);
    } catch (error) {
      const reason = error instanceof Error ? error : new Error(String(error));
      for (const waiter of this.waiters.splice(0)) waiter.reject(reason);
    } finally {
      this.linkRunning = false;
    }
  }

  private async createLinkCode(): Promise<string> {
    const response = await this.fetchFn(`${this.options.webUrl}/api/auth/link`, { method: "POST" });
    if (!response.ok) throw new Error(`link create failed: ${response.status}`);
    return LinkCreate.parse(await response.json()).code;
  }

  private async pollLink(code: string): Promise<{ token: string; exp: number } | undefined> {
    const intervalMs = this.options.linkPollMs ?? 2_000;
    const deadline = Date.now() + (this.options.linkMaxMs ?? 5 * 60_000);
    while (Date.now() < deadline && !this.closed) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
      if (this.token && this.token.exp - nowSeconds() > EXPIRY_SLACK_S) return undefined;
      const result = await this.fetchLinkStatus(code);
      if (result.status === "ok" && result.token) {
        return { token: result.token, exp: result.exp ?? nowSeconds() + LINK_FALLBACK_EXP_S };
      }
    }
    if (this.closed) return undefined;
    throw new Error("link login timed out");
  }

  private async fetchLinkStatus(code: string): Promise<LinkPoll> {
    const response = await this.fetchFn(`${this.options.webUrl}/api/auth/link/${encodeURIComponent(code)}`);
    if (!response.ok) throw new Error(`link poll failed: ${response.status}`);
    return LinkPoll.parse(await response.json());
  }
}

function nowSeconds(): number {
  return Date.now() / 1000;
}

export function createBridgeTransport(channel: Channel, options: BridgeOptions): BridgeTransport {
  return new BridgeTransportImpl(channel, options);
}

export function createFrameTransport(
  shellOrigin: string,
  webUrl: string,
  win: Window = window,
): BridgeTransport {
  return createBridgeTransport(createPostMessageChannel(shellOrigin, win), { mode: "iframe", webUrl });
}
