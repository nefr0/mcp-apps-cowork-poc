import { useView } from "../context/view";
import { useStats } from "../data/api";
import { formatCompactMoney, formatInteger, formatMoney } from "../data/format";

function Figure(props: { label: string; value: string; note?: string }) {
  return (
    <div className="kpi">
      <dt>{props.label}</dt>
      <dd>{props.value}</dd>
      {props.note ? <p>{props.note}</p> : null}
    </div>
  );
}

export function KpiCards() {
  const { applied } = useView();
  const totals = useStats(applied, "revenue");

  if (totals.isError) return <p className="notice notice-error">Could not load totals. Try Apply again.</p>;
  const data = totals.data;
  const average = data && data.count > 0 ? data.total / data.count : null;
  return (
    <dl className="kpi-strip" aria-busy={totals.isPending} aria-label="Key figures">
      <Figure label="Revenue" value={data ? formatCompactMoney(data.total) : "…"} note={data ? formatMoney(data.total) : undefined} />
      <Figure label="Orders" value={data ? formatInteger(data.count) : "…"} />
      <Figure label="Average order" value={average === null ? "…" : formatMoney(average)} />
    </dl>
  );
}
