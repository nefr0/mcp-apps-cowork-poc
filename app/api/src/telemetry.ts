import express, { Router } from "express";
import { z } from "zod";
import { appendJsonl, TIMING_LOG } from "./assetlog";

export const MAX_ENTRIES = 200;

const Entry = z.object({
  name: z.string().max(2048),
  transferSize: z.number(),
  encodedBodySize: z.number(),
  duration: z.number(),
  initiatorType: z.string().max(64),
});

export const ResourceReport = z.object({
  viewId: z.string().max(128),
  entries: z.array(Entry).max(MAX_ENTRIES),
});
export type ResourceReport = z.infer<typeof ResourceReport>;

/** POST /resources (token optional): browser resource timing, to find cache hits. */
export function createTelemetryRouter(logDir: string): Router {
  const router = Router();
  router.post("/resources", express.json({ limit: "256kb" }), (req, res) => {
    const parsed = ResourceReport.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "invalid_body", issues: parsed.error.issues.length });
      return;
    }
    appendJsonl(logDir, TIMING_LOG, {
      ts: new Date().toISOString(),
      sub: req.auth?.sub ?? null,
      ...parsed.data,
    });
    res.status(202).json({ accepted: parsed.data.entries.length });
  });
  return router;
}
