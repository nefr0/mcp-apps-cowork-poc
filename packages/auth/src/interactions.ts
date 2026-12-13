import express from "express";
import type Provider from "oidc-provider";
import type { Env } from "@poc/shared";
import { authenticate } from "./accounts.js";
import { renderConsent, renderError, renderLogin } from "./views.js";

type Handler = (req: express.Request, res: express.Response) => Promise<void>;

function clientLabel(client: { clientName?: string; clientId: string } | undefined): string {
  if (client === undefined) return "an application";
  return client.clientName ?? client.clientId;
}

function frameHeader(env: Env): string {
  return env.allowInframeLogin ? `frame-ancestors ${env.frameAncestors}` : "frame-ancestors 'none'";
}

function formValue(body: unknown, name: string): string {
  const value = (body as Record<string, unknown> | undefined)?.[name];
  return typeof value === "string" ? value : "";
}

async function grantFor(provider: Provider, details: Awaited<ReturnType<Provider["interactionDetails"]>>) {
  const { prompt, params, session, grantId } = details;
  const existing = grantId === undefined ? undefined : await provider.Grant.find(grantId);
  const grant = existing ?? new provider.Grant({ accountId: session?.accountId, clientId: params.client_id as string });
  const missing = prompt.details as {
    missingOIDCScope?: string[];
    missingOIDCClaims?: string[];
    missingResourceScopes?: Record<string, string[]>;
  };
  if (missing.missingOIDCScope) grant.addOIDCScope(missing.missingOIDCScope.join(" "));
  if (missing.missingOIDCClaims) grant.addOIDCClaims(missing.missingOIDCClaims);
  for (const [indicator, scopes] of Object.entries(missing.missingResourceScopes ?? {})) {
    grant.addResourceScope(indicator, scopes.join(" "));
  }
  return grant;
}

export function createInteractionRouter(provider: Provider, env: Env): express.Router {
  const router = express.Router();
  router.use(express.urlencoded({ extended: false }));
  const formAction = env.production
    ? "form-action 'self' https:"
    : "form-action 'self' https: http://localhost:* http://127.0.0.1:*";
  router.use((_req, res, next) => {
    res.set({
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; ${formAction}; ${frameHeader(env)}`,
      "X-Content-Type-Options": "nosniff",
    });
    next();
  });

  const showLogin = async (req: express.Request, res: express.Response, error?: string) => {
    const details = await provider.interactionDetails(req, res);
    const client = await provider.Client.find(details.params.client_id as string);
    res.type("html").send(renderLogin({ uid: details.uid, clientLabel: clientLabel(client), error }));
  };

  const showConsent = async (req: express.Request, res: express.Response) => {
    const details = await provider.interactionDetails(req, res);
    const client = await provider.Client.find(details.params.client_id as string);
    const scope = typeof details.params.scope === "string" ? details.params.scope : "";
    const resource = details.params.resource;
    const resources = ([] as unknown[]).concat(resource ?? []).filter((item): item is string => typeof item === "string");
    res.type("html").send(
      renderConsent({ uid: details.uid, clientLabel: clientLabel(client), scopes: scope.split(" ").filter(Boolean), resources }),
    );
  };

  const show: Handler = async (req, res) => {
    const details = await provider.interactionDetails(req, res);
    if (details.prompt.name === "login") return showLogin(req, res);
    return showConsent(req, res);
  };

  const login: Handler = async (req, res) => {
    const accountId = authenticate(formValue(req.body, "username"), formValue(req.body, "password"), env.demoUserPassword ?? "");
    if (accountId === undefined) {
      res.status(401);
      return showLogin(req, res, "Wrong username or password.");
    }
    await provider.interactionFinished(req, res, { login: { accountId } }, { mergeWithLastSubmission: false });
  };

  const confirm: Handler = async (req, res) => {
    const details = await provider.interactionDetails(req, res);
    const grant = await grantFor(provider, details);
    const grantId = await grant.save();
    await provider.interactionFinished(req, res, { consent: { grantId } }, { mergeWithLastSubmission: true });
  };

  const abort: Handler = async (req, res) => {
    await provider.interactionFinished(
      req,
      res,
      { error: "access_denied", error_description: "End-User aborted interaction" },
      { mergeWithLastSubmission: false },
    );
  };

  router.get("/:uid", show);
  router.post("/:uid/login", login);
  router.post("/:uid/confirm", confirm);
  router.post("/:uid/abort", abort);
  router.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const name = err instanceof Error ? err.name : "Error";
    res.status(400).type("html").send(renderError(`Interaction failed (${name}). Restart sign-in from the app.`));
  });
  return router;
}
