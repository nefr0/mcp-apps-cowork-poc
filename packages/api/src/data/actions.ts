import type { ApplyInput, ApplyResult, Order } from "@poc/shared";
import { filterOrders } from "./query";

export interface LastAction {
  filters: ApplyInput["filters"];
  matched: number;
  at: number;
}

const lastActions = new Map<string, LastAction>();

/** Applies the filter set as the caller's active selection and remembers it per subject (in memory only). */
export function applyAction(orders: readonly Order[], sub: string, input: ApplyInput, now: number = Date.now()): ApplyResult {
  const matched = filterOrders(orders, input.filters).length;
  lastActions.set(sub, { filters: input.filters, matched, at: now });
  return { status: "applied", filters: input.filters, matched };
}

export function getLastAction(sub: string): LastAction | undefined {
  return lastActions.get(sub);
}
