import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useView } from "../context/view";
import { useStats } from "../data/api";
import { formatCompactMoney, formatMoney } from "../data/format";

const ACCENT = "oklch(48% 0.14 255)";
const GRID = "oklch(91% 0.008 85)";
const AXIS = { fontSize: 12, fill: "oklch(45% 0.02 260)" } as const;

function tooltipMoney(value: unknown): string {
  return typeof value === "number" ? formatMoney(value) : String(value);
}

function ChartFrame(props: { title: string; busy: boolean; empty: boolean; children: React.ReactElement }) {
  return (
    <figure className="chart" aria-busy={props.busy}>
      <figcaption>{props.title}</figcaption>
      {props.empty ? <p className="notice">{props.busy ? "Loading chart…" : "No data for these filters."}</p> : <div className="chart-body">{props.children}</div>}
    </figure>
  );
}

export function RevenueByMonth() {
  const { applied } = useView();
  const stats = useStats(applied, "revenue", "month");
  const data = [...(stats.data?.groups ?? [])].sort((left, right) => left.key.localeCompare(right.key));
  return (
    <ChartFrame title="Revenue by month" busy={stats.isFetching} empty={data.length === 0}>
      <ResponsiveContainer width="100%" height={280}>
        <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="key" tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} tickFormatter={formatCompactMoney} width={64} />
          <Tooltip formatter={tooltipMoney} />
          <Line type="monotone" dataKey="value" name="Revenue" stroke={ACCENT} strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export function RevenueByRegion() {
  const { applied } = useView();
  const stats = useStats(applied, "revenue", "region");
  const data = stats.data?.groups ?? [];
  return (
    <ChartFrame title="Revenue by region" busy={stats.isFetching} empty={data.length === 0}>
      <ResponsiveContainer width="100%" height={280}>
        <BarChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="key" tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} tickFormatter={formatCompactMoney} width={64} />
          <Tooltip formatter={tooltipMoney} cursor={{ fill: "oklch(95% 0.01 85)" }} />
          <Bar dataKey="value" name="Revenue" fill={ACCENT} radius={[3, 3, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}
