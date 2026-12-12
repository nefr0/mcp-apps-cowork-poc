import { existsSync } from "node:fs";
import { join } from "node:path";
import express, { Router, type Response } from "express";
import type { Env } from "@poc/shared";

const IMMUTABLE = "public, max-age=31536000, immutable";

function htmlHeaders(env: Env, res: Response): void {
  res.set("Cache-Control", "no-cache");
  res.set("Content-Security-Policy", `frame-ancestors ${env.frameAncestors}`);
}

/** Hashed bundles under /assets are immutable. HTML is revalidated and frame-restricted. */
export function createStaticRouter(env: Env, webDist: string): Router {
  const router = Router();
  router.use(
    "/assets",
    express.static(join(webDist, "assets"), {
      etag: true,
      index: false,
      setHeaders: (res) => {
        res.setHeader("Cache-Control", IMMUTABLE);
      },
    }),
  );
  router.use(
    express.static(webDist, {
      etag: true,
      index: false,
      setHeaders: (res, path) => {
        if (path.endsWith(".html")) htmlHeaders(env, res as unknown as Response);
        else res.setHeader("Cache-Control", "no-cache");
      },
    }),
  );
  router.get(/.*/, (req, res) => {
    const indexFile = join(webDist, "index.html");
    if (req.path.startsWith("/assets/") || !existsSync(indexFile)) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    htmlHeaders(env, res);
    res.sendFile(indexFile, { etag: true, cacheControl: false });
  });
  return router;
}
