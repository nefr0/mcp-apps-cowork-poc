import type { Filters } from "@poc/shared/browser";
import { useEffect } from "react";
import { useTransport } from "../context/transport";
import { useView } from "../context/view";
import { summarizeAction } from "../data/actions";
import { useApplyAction, useStats } from "../data/api";
import { calculate, type CalcResult } from "../data/calc";
import { formatMoney, formatPercent } from "../data/format";
import { Icon } from "./Icons";

/** Projects the month-on-month growth onto the matched revenue (clamped to the API range). */
function scenarioInput(filters: Filters, growthPct: number | null): { filters: Filters; growthPct?: number } {
  if (growthPct === null) return { filters };
  return { filters, growthPct: Math.round(Math.min(Math.max(growthPct, -100), 1000) * 10) / 10 };
}

/** Names the months behind the growth figure, and the partial month left out. */
function growthLabel(result: CalcResult): string {
  if (!result.latestMonth || !result.previousMonth) return "needs two complete months of data";
  const partial = result.partialMonth ? `; ${result.partialMonth} excluded, still in progress` : "";
  return `${result.latestMonth} vs ${result.previousMonth}${partial}`;
}

export function CalcPanel() {
  const transport = useTransport();
  const { applied } = useView();
  const totals = useStats(applied, "revenue");
  const byMonth = useStats(applied, "revenue", "month");
  const byRegion = useStats(applied, "revenue", "region");
  const apply = useApplyAction();
  const ready = Boolean(totals.data && byMonth.data && byRegion.data);
  const result = calculate(totals.data, byMonth.data, byRegion.data);
  const fingerprint = JSON.stringify(result);

  useEffect(() => {
    if (!ready) return;
    transport.emit({ kind: "calc", summary: summarizeAction("calc", { filters: applied, ...JSON.parse(fingerprint) as object }) });
  }, [ready, fingerprint, applied, transport]);

  const growthClass = result.growthPct !== null && result.growthPct < 0 ? "is-down" : "is-up";
  return (
    <section className="panel" aria-labelledby="calc-title">
      <h2 id="calc-title">Calculations</h2>
      <p className="panel-note">Worked out in the browser from the data above.</p>
      <dl className="calc-list">
        <div>
          <dt>Month on month</dt>
          <dd className={growthClass}>{formatPercent(result.growthPct)}</dd>
          <p>{growthLabel(result)}</p>
        </div>
        <div>
          <dt>Average order</dt>
          <dd>{result.avgOrder === null ? "n/a" : formatMoney(result.avgOrder)}</dd>
        </div>
        <div>
          <dt>Top region</dt>
          <dd>{result.topRegion ? result.topRegion.key : "n/a"}</dd>
          {result.topRegion ? <p>{Math.round(result.topRegion.share * 100)}% of revenue</p> : null}
        </div>
      </dl>
      <button type="button" className="btn btn-secondary" disabled={apply.isPending} onClick={() => apply.mutate(scenarioInput(applied, result.growthPct))}>
        <Icon name="calc" />
        Apply scenario
      </button>
      {apply.isSuccess ? (
        <p className="notice" role="status">
          Scenario {apply.data.status}: {apply.data.matched} orders, revenue {formatMoney(apply.data.revenue)}, projected{" "}
          {formatMoney(apply.data.projected_revenue)} at {formatPercent(apply.data.growth_pct)} growth.
        </p>
      ) : null}
      {apply.isError ? <p className="notice notice-error">Scenario failed. Check your session and retry.</p> : null}
    </section>
  );
}
