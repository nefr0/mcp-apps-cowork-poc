import type { Filters } from "@poc/shared/browser";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const compactMoney = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
const integer = new Intl.NumberFormat("en-US");

export const formatMoney = (value: number) => money.format(value);
export const formatCompactMoney = (value: number) => compactMoney.format(value);
export const formatInteger = (value: number) => integer.format(value);

export function formatPercent(value: number | null): string {
  if (value === null) return "n/a";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(1)}%`;
}

export function describeFilters(filters: Filters): string {
  const parts = Object.entries(filters).map(([key, value]) => `${key}=${value}`);
  return parts.length > 0 ? parts.join(", ") : "no filters (all orders)";
}
