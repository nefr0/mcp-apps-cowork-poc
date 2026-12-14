import type { NextFunction, Request, Response } from "express";
import type { Env } from "@poc/shared";

/** Origins that may call the API cross-origin: the inline-mode UI host and the website itself. */
export function allowedOrigins(env: Env): string[] {
  return [`https://${env.uiDomain}`, env.webOrigin];
}

/** Outside production, local hosts on any port (e2e test host sandbox) may also call. */
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/;

export function cors(env: Env) {
  const allowedSet = new Set(allowedOrigins(env));
  const isAllowed = (origin: string): boolean => allowedSet.has(origin) || (!env.production && LOCAL_ORIGIN.test(origin));
  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = req.header("origin");
    res.vary("Origin");
    if (origin === undefined || !isAllowed(origin)) return next();
    res.set("Access-Control-Allow-Origin", origin);
    if (req.method !== "OPTIONS") return next();
    res.set({
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type, X-View-Id",
      "Access-Control-Max-Age": "600",
    });
    res.status(204).end();
  };
}
