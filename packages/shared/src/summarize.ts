import type { StateEventKind } from "./schemas";

interface Limits {
  items: number;
  keys: number;
  text: number;
  depth: number;
}

/** Progressively tighter limits, tried until the output fits. */
const LIMIT_STEPS: readonly Limits[] = [
  { items: 3, keys: 14, text: 60, depth: 4 },
  { items: 2, keys: 10, text: 40, depth: 3 },
  { items: 1, keys: 6, text: 24, depth: 3 },
  { items: 1, keys: 4, text: 16, depth: 2 },
];

const ELLIPSIS = "…";
const encoder = new TextEncoder();

export function byteLength(text: string): number {
  return encoder.encode(text).length;
}

function shrinkText(text: string, limit: number): string {
  return text.length > limit ? text.slice(0, limit) + ELLIPSIS : text;
}

function shrinkArray(items: unknown[], limits: Limits, depth: number): unknown {
  const head = items.slice(0, limits.items).map((item) => shrink(item, limits, depth + 1));
  return { n: items.length, head };
}

function shrinkObject(record: Record<string, unknown>, limits: Limits, depth: number): unknown {
  const entries = Object.entries(record);
  const out: Record<string, unknown> = {};
  for (const [key, value] of entries.slice(0, limits.keys)) out[key] = shrink(value, limits, depth + 1);
  if (entries.length > limits.keys) out._more = entries.length - limits.keys;
  return out;
}

function shrink(value: unknown, limits: Limits, depth: number): unknown {
  if (typeof value === "string") return shrinkText(value, limits.text);
  if (value === null || typeof value !== "object") return value;
  if (depth >= limits.depth) return Array.isArray(value) ? `[${value.length} items]` : "{}";
  if (Array.isArray(value)) return shrinkArray(value, limits, depth);
  return shrinkObject(value as Record<string, unknown>, limits, depth);
}

function truncateBytes(text: string, maxBytes: number): string {
  if (byteLength(text) <= maxBytes) return text;
  let cut = text.slice(0, Math.max(0, maxBytes - byteLength(ELLIPSIS)));
  while (cut.length > 0 && byteLength(cut) + byteLength(ELLIPSIS) > maxBytes) cut = cut.slice(0, -1);
  return cut + ELLIPSIS;
}

/**
 * Compact one-line description of `data` for model context: `<kind> <json>`.
 * Arrays collapse to count plus head, long strings are cut. Never exceeds `maxBytes` (UTF-8).
 */
export function summarize(kind: StateEventKind, data: unknown, maxBytes = 1500): string {
  let text = "";
  for (const limits of LIMIT_STEPS) {
    text = `${kind} ${JSON.stringify(shrink(data, limits, 0)) ?? "undefined"}`;
    if (byteLength(text) <= maxBytes) return text;
  }
  return truncateBytes(text, maxBytes);
}
