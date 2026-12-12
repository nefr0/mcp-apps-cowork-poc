import type { Filters, Order, OrderSort, Stats, StatsQuery } from "@poc/shared";

type Field = "region" | "category" | "status";
const EXACT_FIELDS: readonly Field[] = ["region", "category", "status"];

function matches(order: Order, filters: Filters): boolean {
  if (EXACT_FIELDS.some((field) => filters[field] !== undefined && order[field] !== filters[field])) return false;
  if (filters.date_from !== undefined && order.date < filters.date_from) return false;
  return filters.date_to === undefined || order.date <= filters.date_to;
}

export function filterOrders(orders: readonly Order[], filters: Filters): Order[] {
  return orders.filter((order) => matches(order, filters));
}

const SORTERS: Record<OrderSort, (left: Order, right: Order) => number> = {
  date: (left, right) => left.date.localeCompare(right.date) || left.id.localeCompare(right.id),
  "-date": (left, right) => right.date.localeCompare(left.date) || left.id.localeCompare(right.id),
  amount: (left, right) => left.amount - right.amount || left.id.localeCompare(right.id),
  "-amount": (left, right) => right.amount - left.amount || left.id.localeCompare(right.id),
};

export function sortOrders(orders: readonly Order[], sort: OrderSort | undefined): Order[] {
  return sort === undefined ? [...orders] : [...orders].sort(SORTERS[sort]);
}

export function paginate<T>(items: readonly T[], page: number, pageSize: number): T[] {
  const start = (page - 1) * pageSize;
  return items.slice(start, start + pageSize);
}

function groupKey(order: Order, groupBy: NonNullable<StatsQuery["group_by"]>): string {
  return groupBy === "month" ? order.date.slice(0, 7) : order[groupBy];
}

interface Bucket {
  cents: number;
  count: number;
}

function addTo(bucket: Bucket | undefined, order: Order): Bucket {
  const target = bucket ?? { cents: 0, count: 0 };
  target.cents += Math.round(order.amount * 100);
  target.count += 1;
  return target;
}

function metricValue(metric: StatsQuery["metric"], bucket: Bucket): number {
  if (metric === "orders") return bucket.count;
  if (metric === "revenue") return bucket.cents / 100;
  return bucket.count === 0 ? 0 : Math.round(bucket.cents / bucket.count) / 100;
}

/** Revenue sums amounts in integer cents, so group totals add up exactly. */
export function computeStats(orders: readonly Order[], query: StatsQuery): Stats {
  const matched = filterOrders(orders, query);
  const whole = matched.reduce<Bucket>((total, order) => addTo(total, order), { cents: 0, count: 0 });
  const buckets = new Map<string, Bucket>();
  if (query.group_by !== undefined) {
    for (const order of matched) {
      const key = groupKey(order, query.group_by);
      buckets.set(key, addTo(buckets.get(key), order));
    }
  }
  const groups = [...buckets].map(([key, bucket]) => ({
    key,
    value: metricValue(query.metric, bucket),
    count: bucket.count,
  }));
  groups.sort(query.group_by === "month" ? (left, right) => left.key.localeCompare(right.key) : (left, right) => right.value - left.value || left.key.localeCompare(right.key));
  return {
    metric: query.metric,
    ...(query.group_by === undefined ? {} : { group_by: query.group_by }),
    total: metricValue(query.metric, whole),
    count: whole.count,
    groups,
  };
}
