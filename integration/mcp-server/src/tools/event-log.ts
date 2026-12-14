import { createHash } from "node:crypto";
import { appendFile, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const EVENT_LOG = "mcp-events.jsonl";

const REPO_LOGS = resolve(fileURLToPath(new URL("../../../../logs", import.meta.url)));
const DETAIL_KEYS = ["stage", "reason", "viewId", "open_id"] as const;
const READY_INPUT_KEYS = ["status", "stage", "ancestorOrigins", "host"] as const;

export interface ToolCallRecord {
  tool: string;
  sub: string | undefined;
  startedAt: number;
  input: unknown;
  result: Record<string, unknown> | undefined;
  error?: unknown;
}

export function eventLogPath(logDir?: string): string {
  return join(logDir ?? process.env.LOG_DIR?.trim() ?? REPO_LOGS, EVENT_LOG);
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function hashSub(sub: string | undefined): string | null {
  return sub === undefined ? null : createHash("sha256").update(sub).digest("hex").slice(0, 8);
}

function pick(keys: readonly string[], ...sources: Record<string, unknown>[]): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const key of keys) {
    const source = sources.find((candidate) => candidate[key] !== undefined);
    if (source) picked[key] = source[key];
  }
  return picked;
}

function callStatus(record: ToolCallRecord): string {
  if (record.error !== undefined) return "error";
  const status = record.result?.status;
  return typeof status === "string" ? status : "ok";
}

/** Never includes tokens: only whitelisted scalar fields and a hashed sub. */
export function buildEventLine(record: ToolCallRecord, now: number = Date.now()): Record<string, unknown> {
  const input = asRecord(record.input);
  const line: Record<string, unknown> = {
    ts: new Date(now).toISOString(),
    tool: record.tool,
    sub: hashSub(record.sub),
    duration_ms: now - record.startedAt,
    status: callStatus(record),
    ...pick(DETAIL_KEYS, asRecord(record.result), input),
  };
  if (record.tool === "report_ui_ready") {
    line.input = pick(READY_INPUT_KEYS, input);
  }
  if (record.error !== undefined) {
    line.error = record.error instanceof Error ? record.error.message : String(record.error);
  }
  return line;
}

/** Best effort: a logging failure must never fail the tool call. */
export async function appendEvent(record: ToolCallRecord, logDir?: string): Promise<void> {
  try {
    const path = eventLogPath(logDir);
    await mkdir(resolve(path, ".."), { recursive: true });
    await appendFile(path, `${JSON.stringify(buildEventLine(record))}\n`);
  } catch {
    // ignore
  }
}
