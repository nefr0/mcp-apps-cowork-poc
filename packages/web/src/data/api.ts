import {
  summarize,
  type ApplyInput,
  type ApplyResult,
  type Filters,
  type GroupBy,
  type Me,
  type Metric,
  type OrderSort,
  type OrdersPage,
  type StateEventKind,
  type Stats,
  type Transport,
} from "@poc/shared/browser";
import { keepPreviousData, queryOptions, useMutation, useQuery } from "@tanstack/react-query";
import { useTransport } from "../context/transport";

let baseUrl = "";

export function apiBase(): string {
  return baseUrl;
}

/** Inline mode runs inside the shell page, so API calls need the website origin. */
export function configureApi(options: { baseUrl: string }): void {
  baseUrl = options.baseUrl.replace(/\/$/, "");
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function isAuthFailure(error: unknown): boolean {
  return !(error instanceof ApiError) || error.status === 401 || error.status === 403;
}

type Param = string | number | undefined;

function toQuery(params: Record<string, Param>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

async function request<T>(transport: Transport, path: string, init: RequestInit = {}): Promise<T> {
  const token = await transport.getToken();
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${baseUrl}${path}`, { ...init, headers });
  if (!response.ok) throw new ApiError(response.status, `${path} answered ${response.status}`);
  return (await response.json()) as T;
}

function report(transport: Transport, kind: StateEventKind, data: unknown): void {
  transport.emit({ kind, summary: summarize(kind, data) });
}

export const PREVIEW_PAGE_SIZE = 10;
export const TABLE_PAGE_SIZE = 25;

export interface Paging {
  page: number;
  pageSize: number;
  sort?: OrderSort | undefined;
}

export function meQuery(transport: Transport) {
  return queryOptions({
    queryKey: ["me"],
    queryFn: async () => {
      const me = await request<Me>(transport, "/api/me");
      report(transport, "fetch", { endpoint: "me", ...me });
      return me;
    },
  });
}

export function ordersQuery(transport: Transport, filters: Filters, paging: Paging) {
  return queryOptions({
    queryKey: ["orders", filters, paging],
    queryFn: async () => {
      const query = toQuery({ ...filters, page: paging.page, page_size: paging.pageSize, sort: paging.sort });
      const page = await request<OrdersPage>(transport, `/api/orders${query}`);
      report(transport, "fetch", { endpoint: "orders", filters, page: page.page, total: page.total, rows: page.rows });
      return page;
    },
    placeholderData: keepPreviousData,
  });
}

export function statsQuery(transport: Transport, filters: Filters, metric: Metric, groupBy?: GroupBy) {
  return queryOptions({
    queryKey: ["stats", filters, metric, groupBy ?? null],
    queryFn: async () => {
      const query = toQuery({ ...filters, metric, group_by: groupBy });
      const stats = await request<Stats>(transport, `/api/stats${query}`);
      report(transport, "fetch", { endpoint: "stats", metric, group_by: groupBy, filters, total: stats.total, count: stats.count, groups: stats.groups });
      return stats;
    },
    placeholderData: keepPreviousData,
  });
}

export function useMe() {
  return useQuery(meQuery(useTransport()));
}

export function useOrders(filters: Filters, paging: Paging) {
  return useQuery(ordersQuery(useTransport(), filters, paging));
}

export function useStats(filters: Filters, metric: Metric, groupBy?: GroupBy) {
  return useQuery(statsQuery(useTransport(), filters, metric, groupBy));
}

export async function postApply(transport: Transport, filters: Filters, growthPct?: number): Promise<ApplyResult> {
  const body: ApplyInput = growthPct === undefined ? { filters } : { filters, growth_pct: growthPct };
  const result = await request<ApplyResult>(transport, "/api/actions/apply", { method: "POST", body: JSON.stringify(body) });
  report(transport, "action", { action: "apply", ...result });
  return result;
}

export function useApplyAction() {
  const transport = useTransport();
  return useMutation({
    mutationFn: (input: { filters: Filters; growthPct?: number }) => postApply(transport, input.filters, input.growthPct),
  });
}
