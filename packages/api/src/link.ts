import { randomBytes } from "node:crypto";
import express, { Router } from "express";
import { decodeJwt } from "jose";
import { z } from "zod";
import type { LinkCreate, LinkPoll } from "@poc/shared";
import type { TokenVerifier } from "./middleware/auth";

export const LINK_TTL_MS = 5 * 60 * 1000;
export const MAX_PENDING_LINKS = 1000;
const CODE_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

interface Pending {
  expiresAt: number;
  token?: string;
  exp?: number;
}

export interface LinkOptions {
  verifier: TokenVerifier;
  ttlMs?: number;
  now?: () => number;
}

const Submit = z.object({ token: z.string().min(1).max(8192) });

/**
 * Link-login fallback for hosts where the framed site cannot sign in.
 * The framed page creates a code, the user signs in elsewhere and posts the
 * IdP token against the code, the framed page polls once and the code dies.
 */
export function createLinkRouter(options: LinkOptions): Router {
  const ttl = options.ttlMs ?? LINK_TTL_MS;
  const now = options.now ?? Date.now;
  const store = new Map<string, Pending>();
  const router = Router();
  router.use(express.json({ limit: "16kb" }));

  function sweep(): void {
    const current = now();
    for (const [code, entry] of store) if (entry.expiresAt <= current) store.delete(code);
  }

  function find(code: string | undefined): Pending | undefined {
    sweep();
    return code !== undefined && CODE_PATTERN.test(code) ? store.get(code) : undefined;
  }

  router.post("/", (_req, res) => {
    sweep();
    if (store.size >= MAX_PENDING_LINKS) {
      res.status(429).json({ error: "too_many_pending_links" });
      return;
    }
    const code = randomBytes(16).toString("base64url");
    store.set(code, { expiresAt: now() + ttl });
    const body: LinkCreate = { code };
    res.status(201).json(body);
  });

  router.get("/:code", (req, res) => {
    const entry = find(req.params.code);
    if (!entry) {
      res.status(404).json({ error: "unknown_or_expired_code" });
      return;
    }
    if (entry.token === undefined) {
      const pending: LinkPoll = { status: "pending" };
      res.json(pending);
      return;
    }
    store.delete(req.params.code);
    const done: LinkPoll = { status: "ok", token: entry.token, exp: entry.exp };
    res.json(done);
  });

  router.post("/:code", async (req, res) => {
    const entry = find(req.params.code);
    if (!entry) {
      res.status(404).json({ error: "unknown_or_expired_code" });
      return;
    }
    const body = Submit.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "invalid_body" });
      return;
    }
    try {
      await options.verifier.verifyIdp(body.data.token);
    } catch {
      res.status(401).json({ error: "invalid_token" });
      return;
    }
    entry.token = body.data.token;
    entry.exp = decodeJwt(body.data.token).exp;
    res.status(204).end();
  });

  return router;
}
