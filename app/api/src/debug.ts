import { Router } from "express";
import { ASSET_LOG, readJsonl, TIMING_LOG } from "./assetlog";

interface AssetSummary {
  network_hits: number;
  conditional_hits: number;
  last_ts: string;
}

interface TimingSummary {
  entries: number;
  cache_hits: number;
  network: number;
  last_ts: string;
}

function parseSince(raw: unknown): number {
  if (typeof raw !== "string" || raw === "") return 0;
  const numeric = Number(raw);
  const parsed = Number.isFinite(numeric) ? numeric : Date.parse(raw);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function keep(record: Record<string, unknown>, since: number, viewId: string | undefined): boolean {
  if (viewId !== undefined && record.viewId !== viewId) return false;
  return Date.parse(String(record.ts)) >= since;
}

function summarizeAssets(records: Record<string, unknown>[]): Record<string, AssetSummary> {
  const out: Record<string, AssetSummary> = {};
  for (const record of records) {
    const path = String(record.path);
    const row = (out[path] ??= { network_hits: 0, conditional_hits: 0, last_ts: "" });
    if (record.status === 304) row.conditional_hits += 1;
    else row.network_hits += 1;
    row.last_ts = String(record.ts);
  }
  return out;
}

function summarizeTiming(records: Record<string, unknown>[]): Record<string, TimingSummary> {
  const out: Record<string, TimingSummary> = {};
  for (const record of records) {
    const entries = Array.isArray(record.entries) ? (record.entries as Record<string, unknown>[]) : [];
    for (const entry of entries) {
      const row = (out[String(entry.name)] ??= { entries: 0, cache_hits: 0, network: 0, last_ts: "" });
      row.entries += 1;
      if (entry.transferSize === 0) row.cache_hits += 1;
      else row.network += 1;
      row.last_ts = String(record.ts);
    }
  }
  return out;
}

/** GET /asset-log?since=<iso|epoch ms>&viewId=<id>: cache evidence per asset. */
export function createDebugRouter(logDir: string): Router {
  const router = Router();
  router.get("/asset-log", (req, res) => {
    const since = parseSince(req.query.since);
    const viewId = typeof req.query.viewId === "string" ? req.query.viewId : undefined;
    const matching = (file: string) => readJsonl(logDir, file).filter((record) => keep(record, since, viewId));
    res.json({
      assets: summarizeAssets(matching(ASSET_LOG)),
      resource_timing: summarizeTiming(matching(TIMING_LOG)),
    });
  });
  return router;
}
