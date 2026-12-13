import { join } from "node:path";
import express from "express";
import type { Env } from "@poc/shared";
import { assetLog } from "./assetlog";
import { cors } from "./cors";
import { createDebugRouter } from "./debug";
import { createLinkRouter } from "./link";
import { createTokenVerifier, requireAuth, type KeyResolvers } from "./middleware/auth";
import { createStaticRouter } from "./static";
import { createTelemetryRouter } from "./telemetry";
import { createUploadsRouter } from "./uploads";

export interface AppOptions {
  env: Env;
  /** Mounted at /api behind auth. */
  dataRouter: express.Router;
  /** Built website. Defaults to packages/web/dist. */
  webDist?: string;
  /** Test hook: replaces remote JWKS lookups. */
  keyResolvers?: KeyResolvers;
}

export const DEFAULT_WEB_DIST = join(import.meta.dirname, "../../web/dist");

export function createApp(options: AppOptions): express.Express {
  const { env, dataRouter } = options;
  const verifier = createTokenVerifier(env, options.keyResolvers);
  const app = express();
  app.set("trust proxy", true);
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.set("X-Content-Type-Options", "nosniff");
    next();
  });
  app.use(cors(env));
  app.use("/assets", assetLog(env.logDir));
  app.get("/healthz", (_req, res) => {
    res.json({ ok: true, service: "api" });
  });

  // Public API routes first; everything else under /api needs a token.
  app.use("/api/auth/link", createLinkRouter({ verifier }));
  app.use("/api/telemetry", requireAuth(verifier, { optional: true }), createTelemetryRouter(env.logDir));
  app.use("/api", requireAuth(verifier));
  app.use("/api/debug", createDebugRouter(env.logDir));
  app.use("/api/uploads", createUploadsRouter());
  app.use("/api", dataRouter);
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "not_found" });
  });

  app.use(createStaticRouter(env, options.webDist ?? DEFAULT_WEB_DIST));
  return app;
}
