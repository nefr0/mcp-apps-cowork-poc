import { isGroupList } from "@poc/shared";

const LARGE_CAP_BYTES = 4000;
const DEFAULT_CAP_BYTES = 1500;
const LARGE_TOOLS: ReadonlySet<string> = new Set(["get_ui_state", "query_sales_data", "get_asset_fetch_log", "get_uploaded_file"]);
const MAX_STRING_CHARS = 200;

type Json = Record<string, unknown>;

export function capFor(tool: string): number {
  return LARGE_TOOLS.has(tool) ? LARGE_CAP_BYTES : DEFAULT_CAP_BYTES;
}

function byteLength(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value));
}

function collectArrays(value: unknown, found: unknown[][] = []): unknown[][] {
  if (Array.isArray(value)) {
    found.push(value);
    for (const item of value) collectArrays(item, found);
  } else if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) collectArrays(child, found);
  }
  return found;
}

/** Stats group lists are the last thing to lose items: a missing region or month misleads the model. */
function largestArray(root: Json, keepGroups: boolean): unknown[] | undefined {
  let largest: unknown[] | undefined;
  let largestSize = 0;
  for (const array of collectArrays(root)) {
    if (array.length === 0 || (keepGroups && isGroupList(array))) continue;
    const size = byteLength(array);
    if (size > largestSize) {
      largest = array;
      largestSize = size;
    }
  }
  return largest;
}

function clipStrings(root: Json): Json {
  const clipped: Json = {};
  for (const [key, value] of Object.entries(root)) {
    if (typeof value === "string") clipped[key] = Array.from(value).slice(0, MAX_STRING_CHARS).join("");
    else if (value === null || typeof value !== "object") clipped[key] = value;
  }
  return clipped;
}

/** Compact JSON within capBytes: pops items off the largest array first (stats group lists last), then keeps scalar fields only. */
export function boundedJson(result: Json, capBytes: number): string {
  if (byteLength(result) <= capBytes) return JSON.stringify(result);
  const work = structuredClone(result);
  work.truncated = true;
  for (const keepGroups of [true, false]) {
    for (let array = largestArray(work, keepGroups); array; array = largestArray(work, keepGroups)) {
      array.pop();
      if (byteLength(work) <= capBytes) return JSON.stringify(work);
    }
  }
  const scalars = { ...clipStrings(work), truncated: true };
  return JSON.stringify(scalars);
}

export function modelText(tool: string, summary: string, result: Json): string {
  const budget = capFor(tool) - Buffer.byteLength(summary) - 1;
  return `${summary}\n${boundedJson(result, budget)}`;
}
