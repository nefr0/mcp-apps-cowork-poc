import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { Router } from "express";
import { generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { loadEnv, type Env } from "@poc/shared";
import { createApp } from "../src/app";

export const WEB_URL = "https://web.test";
export const MCP_URL = "https://mcp.test/mcp";
export const AUTH_URL = "https://auth.test";

export interface Harness {
  env: Env;
  base: string;
  logDir: string;
  server: Server;
  signIdp(claims?: { aud?: string; iss?: string; sub?: string }): Promise<string>;
  signMcp(claims?: { aud?: string; iss?: string; sub?: string }): Promise<string>;
  close(): Promise<void>;
}

async function sign(key: CryptoKey, alg: string, iss: string, claims: { aud?: string; sub?: string }) {
  return new SignJWT({})
    .setProtectedHeader({ alg })
    .setIssuer(iss)
    .setAudience(claims.aud ?? WEB_URL)
    .setSubject(claims.sub ?? "user-1")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(key);
}

export async function startHarness(): Promise<Harness> {
  const root = mkdtempSync(join(tmpdir(), "api-test-"));
  const logDir = join(root, "logs");
  const webDist = join(root, "dist");
  mkdirSync(join(webDist, "assets"), { recursive: true });
  writeFileSync(join(webDist, "index.html"), "<!doctype html><title>x</title>");
  writeFileSync(join(webDist, "assets", "x.js"), "export const x = 1;\n");

  const env = loadEnv("web", {
    PUBLIC_WEB_URL: WEB_URL,
    PUBLIC_MCP_URL: MCP_URL,
    PUBLIC_AUTH_URL: AUTH_URL,
    LOG_DIR: logDir,
  });
  const idp = await generateKeyPair("RS256");
  const mcp = await generateKeyPair("ES256");
  const dataRouter = Router();
  dataRouter.get("/me", (req, res) => {
    res.json({ sub: req.auth?.sub, iss: req.auth?.iss });
  });
  const app = createApp({
    env,
    dataRouter,
    webDist,
    keyResolvers: { idp: async () => idp.publicKey, mcp: async () => mcp.publicKey },
  });
  const server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const { port } = server.address() as AddressInfo;
  return {
    env,
    base: `http://127.0.0.1:${port}`,
    logDir,
    server,
    signIdp: (claims = {}) => sign(idp.privateKey, "RS256", claims.iss ?? AUTH_URL, claims),
    signMcp: (claims = {}) => sign(mcp.privateKey, "ES256", claims.iss ?? MCP_URL, claims),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
