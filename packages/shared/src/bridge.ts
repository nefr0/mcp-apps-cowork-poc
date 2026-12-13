import { z } from "zod";
import { Filters, Stage, StateEvent, UiCommand, UiMode } from "./schemas";

export const BRIDGE_VER = 1;

const UiState = z.record(z.string(), z.unknown());

/** Payload schema per message type. web to shell first, then shell to web. */
export const BRIDGE_PAYLOADS = {
  hello: z.object({}),
  ready: z.object({ stage: Stage }),
  failed: z.object({ stage: z.string(), reason: z.string() }),
  "token:request": z.object({}),
  "state:event": StateEvent.partial({ ts: true }),
  "ui:prompt": z.object({ text: z.string() }),
  "ui:tool": z.object({ name: z.string(), args: z.record(z.string(), z.unknown()) }),
  "ui:openLink": z.object({ url: z.string() }),
  "ui:attach": z.object({
    id: z.string(),
    name: z.string(),
    mime: z.string(),
    note: z.string(),
    excerpt: z.string().max(2000).optional(),
    image: z.object({ mimeType: z.string(), data: z.string().max(1_400_000) }).optional(),
  }),
  "cmd:ack": z.object({ command_id: z.string(), ok: z.boolean(), state: UiState }),
  init: z.object({ viewId: z.string(), filters: Filters, mode: UiMode }),
  token: z.object({ jwt: z.string(), exp: z.number() }),
  cmd: UiCommand,
  "tool:result": z.object({
    name: z.string(),
    ok: z.boolean(),
    result: z.unknown().optional(),
    error: z.string().optional(),
  }),
  "view:call": z.object({ tool: z.string(), args: z.record(z.string(), z.unknown()) }),
  "view:result": z.object({
    ok: z.boolean(),
    result: z.record(z.string(), z.unknown()).optional(),
    error: z.string().optional(),
  }),
} as const;

export type BridgeType = keyof typeof BRIDGE_PAYLOADS;
export type BridgePayload<T extends BridgeType> = z.infer<(typeof BRIDGE_PAYLOADS)[T]>;

export const WEB_TO_SHELL_TYPES = [
  "hello",
  "ready",
  "failed",
  "token:request",
  "state:event",
  "ui:prompt",
  "ui:tool",
  "ui:openLink",
  "ui:attach",
  "cmd:ack",
  "view:result",
] as const satisfies readonly BridgeType[];

export const SHELL_TO_WEB_TYPES = ["init", "token", "cmd", "tool:result", "view:call"] as const satisfies readonly BridgeType[];

function messageSchema<T extends BridgeType>(type: T) {
  return z.object({
    poc: z.literal("bridge"),
    ver: z.literal(BRIDGE_VER),
    type: z.literal(type),
    id: z.string().optional(),
    payload: BRIDGE_PAYLOADS[type],
  });
}

export const BridgeMessage = z.discriminatedUnion("type", [
  messageSchema("hello"),
  messageSchema("ready"),
  messageSchema("failed"),
  messageSchema("token:request"),
  messageSchema("state:event"),
  messageSchema("ui:prompt"),
  messageSchema("ui:tool"),
  messageSchema("ui:openLink"),
  messageSchema("ui:attach"),
  messageSchema("cmd:ack"),
  messageSchema("init"),
  messageSchema("token"),
  messageSchema("cmd"),
  messageSchema("tool:result"),
  messageSchema("view:call"),
  messageSchema("view:result"),
]);
export type BridgeMessage = z.infer<typeof BridgeMessage>;

export interface BridgeEnvelope<T extends BridgeType = BridgeType> {
  poc: "bridge";
  ver: typeof BRIDGE_VER;
  type: T;
  id?: string;
  payload: BridgePayload<T>;
}

export function makeEnvelope<T extends BridgeType>(
  type: T,
  payload: BridgePayload<T>,
  id?: string,
): BridgeEnvelope<T> {
  const envelope: BridgeEnvelope<T> = { poc: "bridge", ver: BRIDGE_VER, type, payload };
  if (id !== undefined) envelope.id = id;
  return envelope;
}

/**
 * Validate a postMessage `event.data`. Returns null when the sender origin is not
 * exactly `expectedOrigin` or the data is not a valid bridge envelope.
 */
export function parseEnvelope(
  data: unknown,
  eventOrigin: string,
  expectedOrigin: string,
): BridgeMessage | null {
  if (eventOrigin !== expectedOrigin) return null;
  const parsed = BridgeMessage.safeParse(data);
  return parsed.success ? parsed.data : null;
}
