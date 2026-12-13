import type {
  AckUiCommandInput,
  Filters,
  GetUiStateInput,
  GetUiStateResult,
  ReportUiReadyInput,
  SaveSnapshotInput,
  SaveSnapshotResult,
  Stage,
  StateEvent,
  SyncUiStateInput,
  UiCommand,
  UiStatus,
} from "./schemas";
import type { BridgePayload } from "./bridge";
import type { Env, Jwk } from "./env";

export type UiStateRecord = Record<string, unknown>;

export interface OpenOptions {
  open_id?: string | undefined;
}

export interface EnqueueResult {
  status: "applied" | "failed" | "no_active_view" | "timeout";
  state?: UiStateRecord;
  message?: string;
}

/** Pending-open, readiness and command long-poll bookkeeping, keyed by user sub. */
export interface UiCoordinator {
  open(sub: string, options: OpenOptions, waitMs: number): Promise<UiStatus>;
  status(sub: string, waitMs: number): Promise<UiStatus>;
  reportReady(sub: string, input: ReportUiReadyInput): void;
  enqueue(sub: string, cmd: Omit<UiCommand, "id">, timeoutMs: number): Promise<EnqueueResult>;
  poll(sub: string, viewId: string, waitMs: number): Promise<UiCommand[]>;
  ack(sub: string, input: AckUiCommandInput): void;
  activeViewId(sub: string): string | undefined;
}

/**
 * In-memory per sub+viewId state and event ring. Reads cover the active view only:
 * `activeViewId` (the coordinator's latest ready view) or, when absent, the latest synced view.
 */
export interface UiStateStore {
  sync(sub: string, input: SyncUiStateInput): void;
  query(sub: string, input: GetUiStateInput, activeViewId?: string): GetUiStateResult;
  currentFilters(sub: string, activeViewId?: string): Filters;
  saveSnapshot(sub: string, input: SaveSnapshotInput, activeViewId?: string): SaveSnapshotResult;
}

export interface UiToken {
  token: string;
  exp: number;
}

export interface TokenIssuer {
  mintUiToken(sub: string, viewId: string): Promise<UiToken>;
  mintApiToken(sub: string): Promise<string>;
  jwks(): Promise<{ keys: Jwk[] }>;
}

export class AuthError extends Error {
  readonly status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

export interface McpAuth {
  /** Validates `Authorization: Bearer ...` for the MCP audience. Throws AuthError. */
  verify(authorization?: string): Promise<{ sub: string }>;
}

export interface ToolDeps {
  coordinator: UiCoordinator;
  store: UiStateStore;
  issuer: TokenIssuer;
  env: Env;
}

export type TransportMode = "standalone" | "iframe" | "inline";

export interface TransportInit {
  viewId?: string;
  filters: Filters;
}

export interface CommandResult {
  ok: boolean;
  state: UiStateRecord;
}

/** Runs one view tool against the live screen; rejects on unknown tool or failure. */
export type ViewCallHandler = (tool: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;

/** Website side of the host link. standalone: direct auth; iframe: bridge; inline: same-window. */
export interface Transport {
  mode: TransportMode;
  init(): Promise<TransportInit>;
  getToken(): Promise<string>;
  emit(event: Omit<StateEvent, "ts">): void;
  /** Registers the command handler; returns an unsubscribe function. */
  onCommand(handler: (cmd: UiCommand) => Promise<CommandResult>): () => void;
  /** Registers the view-tool handler; calls arriving earlier are queued. Returns an unsubscribe function. */
  onViewCall(handler: ViewCallHandler): () => void;
  ready(stage: Stage): void;
  failed(stage: string, reason: string): void;
  prompt(text: string): void;
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  openLink(url: string): void;
  /** Asks the host to attach an uploaded file to the user's next message. */
  attach(payload: BridgePayload<"ui:attach">): void;
}
