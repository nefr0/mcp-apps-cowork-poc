import { createHash, randomBytes } from "node:crypto";
import { AUTH_URL, DEMO_PASSWORD, DEMO_USER, MCP_URL } from "./urls.js";

const REDIRECT_URI = "http://127.0.0.1:9/cb";
const MAX_HOPS = 15;

interface Discovery {
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint: string;
}

interface Hop {
  status: number;
  url: string;
  location: string | null;
  body: string;
}

class CookieJar {
  private readonly cookies = new Map<string, string>();

  store(headers: Headers): void {
    for (const line of headers.getSetCookie()) {
      const pair = line.split(";")[0] ?? "";
      const split = pair.indexOf("=");
      if (split > 0) this.cookies.set(pair.slice(0, split), pair.slice(split + 1));
    }
  }

  header(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  }
}

function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

async function discover(): Promise<Discovery> {
  const response = await fetch(`${AUTH_URL}/.well-known/openid-configuration`);
  if (!response.ok) throw new Error(`discovery failed: ${response.status}`);
  return (await response.json()) as Discovery;
}

async function registerClient(endpoint: string): Promise<string> {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "e2e-test-client",
      redirect_uris: [REDIRECT_URI],
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  });
  if (!response.ok) throw new Error(`client registration failed: ${response.status}`);
  return ((await response.json()) as { client_id: string }).client_id;
}

async function hop(jar: CookieJar, url: string, form?: URLSearchParams): Promise<Hop> {
  const headers: Record<string, string> = {};
  const cookie = jar.header();
  if (cookie) headers.cookie = cookie;
  if (form) headers["content-type"] = "application/x-www-form-urlencoded";
  const response = await fetch(url, {
    method: form ? "POST" : "GET",
    headers,
    body: form,
    redirect: "manual",
  });
  jar.store(response.headers);
  return { status: response.status, url, location: response.headers.get("location"), body: await response.text() };
}

function attr(tag: string, name: string): string | undefined {
  return new RegExp(`${name}=["']([^"']*)["']`, "i").exec(tag)?.[1];
}

function decodeHtml(value: string): string {
  return value.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x2F;/gi, "/");
}

/** Builds the submission of the first HTML form: hidden values, credentials, first submit button. */
function parseForm(page: Hop): { action: string; fields: URLSearchParams } {
  const formTag = /<form\b[^>]*>/i.exec(page.body)?.[0];
  if (!formTag) throw new Error(`no login or consent form at ${page.url} (status ${page.status})`);
  const action = new URL(decodeHtml(attr(formTag, "action") ?? ""), page.url).toString();
  const fields = new URLSearchParams();
  for (const input of page.body.match(/<(input|button)\b[^>]*>/gi) ?? []) {
    const name = attr(input, "name");
    if (!name) continue;
    const type = (attr(input, "type") ?? "text").toLowerCase();
    if (type === "password") fields.set(name, DEMO_PASSWORD);
    else if (/^(login|username|user|email)$/i.test(name)) fields.set(name, DEMO_USER);
    else if (type === "hidden" || (/^(submit|button)$/i.test(type) && !fields.has(name))) {
      fields.set(name, decodeHtml(attr(input, "value") ?? ""));
    }
  }
  return { action, fields };
}

function extractCode(location: string, state: string): string | null {
  if (!location.startsWith(REDIRECT_URI)) return null;
  const target = new URL(location);
  const error = target.searchParams.get("error");
  if (error) throw new Error(`authorization failed: ${error} ${target.searchParams.get("error_description") ?? ""}`);
  if (target.searchParams.get("state") !== state) throw new Error("state mismatch");
  const code = target.searchParams.get("code");
  if (!code) throw new Error("redirect without code");
  return code;
}

/** Follows redirects by hand and submits login/consent forms until the redirect URI is hit. */
async function runAuthorization(start: string, state: string): Promise<string> {
  const jar = new CookieJar();
  let current = await hop(jar, start);
  for (let count = 0; count < MAX_HOPS; count += 1) {
    if (current.location) {
      const next = new URL(current.location, current.url).toString();
      const code = extractCode(next, state);
      if (code) return code;
      current = await hop(jar, next);
      continue;
    }
    const form = parseForm(current);
    current = await hop(jar, form.action, form.fields);
  }
  throw new Error("authorization did not reach the redirect URI");
}

async function exchangeCode(discovery: Discovery, clientId: string, code: string, verifier: string): Promise<string> {
  const response = await fetch(discovery.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT_URI,
      client_id: clientId,
      code_verifier: verifier,
      resource: MCP_URL,
    }),
  });
  if (!response.ok) throw new Error(`token exchange failed: ${response.status}`);
  return ((await response.json()) as { access_token: string }).access_token;
}

/** Access token for alice, audience = PUBLIC_MCP_URL, via scripted PKCE against the auth service. */
export async function getAccessToken(): Promise<string> {
  const discovery = await discover();
  const clientId = await registerClient(discovery.registration_endpoint);
  const { verifier, challenge } = pkcePair();
  const state = randomBytes(8).toString("hex");
  const query = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: REDIRECT_URI,
    scope: "openid profile",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: MCP_URL,
  });
  const code = await runAuthorization(`${discovery.authorization_endpoint}?${query}`, state);
  return exchangeCode(discovery, clientId, code, verifier);
}
