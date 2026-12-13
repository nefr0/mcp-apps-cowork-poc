import type { Stats } from "@poc/shared/browser";

export interface CalcResult {
  /** Percent change of the last complete month against the one before, or null without two complete months. */
  growthPct: number | null;
  /** Last complete month (the growth numerator). */
  latestMonth: string | null;
  /** Month before `latestMonth` (the growth base). */
  previousMonth: string | null;
  /** The month still in progress, left out of the growth because its total is partial. */
  partialMonth: string | null;
  avgOrder: number | null;
  topRegion: { key: string; value: number; share: number } | null;
}

/** YYYY-MM of `now` in UTC, the same calendar the API groups months by. */
export function monthKey(now: Date): string {
  return now.toISOString().slice(0, 7);
}

/** Client-side calculations over data the page already fetched. A month counts once it has ended. */
export function calculate(totals?: Stats, byMonth?: Stats, byRegion?: Stats, now: Date = new Date()): CalcResult {
  const current = monthKey(now);
  const months = [...(byMonth?.groups ?? [])].sort((left, right) => left.key.localeCompare(right.key));
  const complete = months.filter((month) => month.key < current);
  const latest = complete.at(-1);
  const previous = complete.at(-2);
  const partial = months.find((month) => month.key >= current);
  const growthPct = latest && previous && previous.value !== 0 ? ((latest.value - previous.value) / previous.value) * 100 : null;
  const avgOrder = totals && totals.count > 0 ? totals.total / totals.count : null;
  const top = [...(byRegion?.groups ?? [])].sort((left, right) => right.value - left.value)[0];
  const regionTotal = byRegion?.total ?? 0;
  return {
    growthPct,
    latestMonth: latest?.key ?? null,
    previousMonth: previous?.key ?? null,
    partialMonth: partial?.key ?? null,
    avgOrder,
    topRegion: top ? { key: top.key, value: top.value, share: regionTotal > 0 ? top.value / regionTotal : 0 } : null,
  };
}
