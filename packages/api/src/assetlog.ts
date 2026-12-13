import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { NextFunction, Request, Response } from "express";

export const ASSET_LOG = "asset-requests.jsonl";
export const TIMING_LOG = "resource-timing.jsonl";

const ensuredDirs = new Set<string>();

export function appendJsonl(dir: string, file: string, record: unknown): void {
  if (!ensuredDirs.has(dir)) {
    mkdirSync(dir, { recursive: true });
    ensuredDirs.add(dir);
  }
  appendFileSync(join(dir, file), `${JSON.stringify(record)}\n`);
}

export function readJsonl(dir: string, file: string): Record<string, unknown>[] {
  const path = join(dir, file);
  if (!existsSync(path)) return [];
  const records: Record<string, unknown>[] = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    try {
      records.push(JSON.parse(line) as Record<string, unknown>);
    } catch {
      // A torn line must not break the summary.
    }
  }
  return records;
}

function viewFromReferer(referer: string | undefined): string | undefined {
  if (referer === undefined) return undefined;
  try {
    const params = new URL(referer).searchParams;
    return params.get("v") ?? params.get("viewId") ?? undefined;
  } catch {
    return undefined;
  }
}

function queryView(req: Request): string | undefined {
  const value = req.query.v;
  return typeof value === "string" ? value : undefined;
}

export function viewIdOf(req: Request): string | undefined {
  return queryView(req) ?? req.header("x-view-id") ?? viewFromReferer(req.header("referer"));
}

/** Logs one JSONL line per /assets/* response. Never logs auth headers. */
export function assetLog(logDir: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    res.on("finish", () => {
      try {
        appendJsonl(logDir, ASSET_LOG, {
          ts: new Date().toISOString(),
          path: req.baseUrl + req.path,
          status: res.statusCode,
          if_none_match: req.header("if-none-match") ?? null,
          sec_fetch_dest: req.header("sec-fetch-dest") ?? null,
          sec_fetch_site: req.header("sec-fetch-site") ?? null,
          referer: req.header("referer") ?? null,
          ua: req.header("user-agent") ?? null,
          viewId: viewIdOf(req) ?? null,
          cf_ray: req.header("cf-ray") ?? null,
        });
      } catch (error) {
        console.error("asset log write failed", (error as Error).message);
      }
    });
    next();
  };
}
