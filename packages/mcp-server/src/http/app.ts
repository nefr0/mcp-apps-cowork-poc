import express, { type NextFunction, type Request, type RequestHandler, type Response } from "express";
import type {} from "@modelcontextprotocol/express";
import { McpServer } from "@modelcontextprotocol/server";
import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import { AuthError, type Env, type McpAuth, type TokenIssuer } from "@poc/shared";
import type { VerifiedClaims } from "./auth";

export interface CreateAppOptions {
  env: Env;
  auth: McpAuth;
  issuer: TokenIssuer;
  /** Called for each request on a fresh McpServer (stateless). */
  register: (server: McpServer) => void;
  scopes?: string[];
}

const SERVER_INFO = { name: "mcpapps-poc", version: "0.0.0" };
const PRM_PATH = "/.well-known/oauth-protected-resource";

function jsonRpcError(res: Response, status: number, code: number, message: string): void {
  res.status(status).json({ jsonrpc: "2.0", error: { code, message }, id: null });
}

function allowAnyOrigin(req: Request, res: Response, next: NextFunction): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "*");
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  next();
}

function authMiddleware(auth: McpAuth, challenge: string): RequestHandler {
  return async (req, res, next) => {
    try {
      const claims: VerifiedClaims = await auth.verify(req.headers.authorization);
      const token = /^Bearer +(\S+)$/i.exec(req.headers.authorization ?? "")?.[1] ?? "";
      req.auth = {
        token,
        clientId: claims.clientId ?? "unknown",
        scopes: claims.scopes ?? [],
        expiresAt: claims.exp,
        extra: { sub: claims.sub },
      };
      next();
    } catch (err) {
      const failure = err instanceof AuthError ? err : new AuthError("unauthorized");
      if (failure.status === 401) res.setHeader("WWW-Authenticate", challenge);
      res.status(failure.status).json({ error: failure.status === 401 ? "unauthorized" : "unavailable" });
    }
  };
}

function mcpPostHandler(register: (server: McpServer) => void): RequestHandler {
  return async (req, res) => {
    const server = new McpServer(SERVER_INFO);
    const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      register(server);
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent) jsonRpcError(res, 500, -32603, "Internal server error");
    }
  };
}

function methodNotAllowed(_req: Request, res: Response): void {
  res.setHeader("Allow", "POST");
  jsonRpcError(res, 405, -32000, "Method not allowed: stateless server, use POST");
}

function bodyErrorHandler(err: unknown, _req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) return next(err);
  jsonRpcError(res, 400, -32700, "Parse error");
}

export function createApp(options: CreateAppOptions): express.Express {
  const { env, auth, issuer, register } = options;
  const mcpPath = new URL(env.publicMcpUrl).pathname.replace(/\/+$/, "") || "/";
  const metadataUrl = `${env.mcpOrigin}${PRM_PATH}`;
  const metadata = {
    resource: env.publicMcpUrl,
    authorization_servers: [env.publicAuthUrl],
    bearer_methods_supported: ["header"],
    scopes_supported: options.scopes ?? ["openid"],
  };
  const requireAuth = authMiddleware(auth, `Bearer resource_metadata="${metadataUrl}"`);

  const app = express();
  app.set("trust proxy", true);
  app.disable("x-powered-by");
  app.use("/.well-known", allowAnyOrigin);
  app.get("/healthz", (_req, res) => void res.json({ ok: true }));
  app.get([PRM_PATH, `${PRM_PATH}${mcpPath === "/" ? "" : mcpPath}`], (_req, res) => void res.json(metadata));
  app.get("/.well-known/jwks.json", async (_req, res) => {
    res.setHeader("Cache-Control", "public, max-age=300");
    res.json(await issuer.jwks());
  });
  app.post(mcpPath, requireAuth, express.json({ limit: "1mb" }), mcpPostHandler(register));
  app.all(mcpPath, requireAuth, methodNotAllowed);
  app.use(bodyErrorHandler);
  return app;
}
