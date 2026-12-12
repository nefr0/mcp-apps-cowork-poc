import type { ApplyInput, ApplyResult, Order } from "@poc/shared";
import { filterOrders } from "./query";

export interface LastAction {
  filters: ApplyInput["filters"];
  matched: number;
  at: number;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

const lastActions = new Map<string, LastAction>();

/** Applies the filter set as the caller's active selection and remembers it per subject (in memory only). */
export function applyAction(orders: readonly Order[], sub: string, input: ApplyInput, now: number = Date.now()): ApplyResult {
  const matchedOrders = filterOrders(orders, input.filters);
  const matched = matchedOrders.length;
  const revenue = roundMoney(matchedOrders.reduce((total, order) => total + order.amount, 0));
  const growthPct = input.growth_pct ?? 0;
  lastActions.set(sub, { filters: input.filters, matched, at: now });
  return {
    status: "applied",
    filters: input.filters,
    matched,
    revenue,
    avg_order: matched > 0 ? roundMoney(revenue / matched) : 0,
    growth_pct: growthPct,
    projected_revenue: roundMoney(revenue * (1 + growthPct / 100)),
  };
}

export function getLastAction(sub: string): LastAction | undefined {
  return lastActions.get(sub);
}
