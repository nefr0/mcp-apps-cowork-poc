import { existsSync } from "node:fs";
import { join } from "node:path";
import express, { Router, type Response } from "express";
import type { Env } from "@poc/shared";

const IMMUTABLE = "public, max-age=31536000, immutable";
// Cloudflare edge only: keeps requests reaching origin so the asset log sees every fetch.
const EDGE_NO_STORE = "no-store";

function htmlHeaders(env: Env, res: Response): void {
  res.set("Cache-Control", "no-cache");
  res.set("Cloudflare-CDN-Cache-Control", EDGE_NO_STORE);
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
        res.setHeader("Cloudflare-CDN-Cache-Control", EDGE_NO_STORE);
      },
    }),
  );
  // express.static ignores dot dirs; inline mode reads the build manifest from here.
  router.get("/.vite/manifest.json", (_req, res) => {
    res.sendFile(join(webDist, ".vite", "manifest.json"), { etag: true, cacheControl: false, dotfiles: "allow", headers: { "Cache-Control": "no-cache" } });
  });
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
