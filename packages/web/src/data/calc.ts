import type { Stats } from "@poc/shared/browser";

export interface CalcResult {
  /** Percent change of the latest month against the one before, or null with fewer than two months. */
  growthPct: number | null;
  latestMonth: string | null;
  avgOrder: number | null;
  topRegion: { key: string; value: number; share: number } | null;
}

/** Client-side calculations over data the page already fetched. */
export function calculate(totals?: Stats, byMonth?: Stats, byRegion?: Stats): CalcResult {
  const months = [...(byMonth?.groups ?? [])].sort((left, right) => left.key.localeCompare(right.key));
  const latest = months.at(-1);
  const previous = months.at(-2);
  const growthPct = latest && previous && previous.value !== 0 ? ((latest.value - previous.value) / previous.value) * 100 : null;
  const avgOrder = totals && totals.count > 0 ? totals.total / totals.count : null;
  const top = [...(byRegion?.groups ?? [])].sort((left, right) => right.value - left.value)[0];
  const regionTotal = byRegion?.total ?? 0;
  return {
    growthPct,
    latestMonth: latest?.key ?? null,
    avgOrder,
    topRegion: top ? { key: top.key, value: top.value, share: regionTotal > 0 ? top.value / regionTotal : 0 } : null,
  };
}
