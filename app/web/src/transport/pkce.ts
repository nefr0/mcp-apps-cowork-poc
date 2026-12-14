import * as oauth from "oauth4webapi";
import { webConfig, type WebConfig } from "./config";

export const CLIENT_ID = "web-spa";
export const SCOPE = "openid profile offline_access";
const REFRESH_MARGIN_S = 60;
const KEY_TOKEN = "poc.token";
const KEY_PENDING = "poc.pkce";

interface StoredToken {
  token: string;
  exp: number;
  refresh?: string;
}

interface PendingAuth {
  state: string;
  verifier: string;
  linkCode?: string;
}

export interface PkceDeps {
  fetchFn?: typeof fetch;
  storage?: Storage;
  origin?: string;
  now?: () => number;
  redirect?: (url: string) => void;
}

export interface PkceAuth {
  buildAuthorizationUrl(linkCode?: string): Promise<URL>;
  login(linkCode?: string): Promise<void>;
  /** Exchanges `?code=&state=` for tokens; returns the link code the login was started for. */
  handleCallback(currentUrl?: string): Promise<{ linkCode?: string }>;
  getToken(): Promise<string>;
  hasSession(): boolean;
}

export function createPkceAuth(config: WebConfig, deps: PkceDeps = {}): PkceAuth {
  const fetchFn = deps.fetchFn ?? ((...args) => fetch(...args));
  const store = deps.storage ?? sessionStorage;
  const origin = deps.origin ?? window.location.origin;
  const now = deps.now ?? (() => Date.now() / 1000);
  const redirect = deps.redirect ?? ((url) => window.location.assign(url));
  const redirectUri = `${origin}/auth/callback`;
  const client: oauth.Client = { client_id: CLIENT_ID, token_endpoint_auth_method: "none" };
  const issuer = new URL(config.authUrl);
  const httpOptions = {
    [oauth.customFetch]: fetchFn,
    ...(issuer.protocol === "http:" ? { [oauth.allowInsecureRequests]: true } : {}),
  };
  let metadata: oauth.AuthorizationServer | undefined;
  let memory: StoredToken | undefined;

  async function discover(): Promise<oauth.AuthorizationServer> {
    if (metadata) return metadata;
    const response = await oauth.discoveryRequest(issuer, httpOptions);
    metadata = await oauth.processDiscoveryResponse(issuer, response);
    return metadata;
  }

  function persist(tokens: oauth.TokenEndpointResponse, previousRefresh?: string): StoredToken {
    const lifetime = tokens.expires_in ?? 300;
    memory = {
      token: tokens.access_token,
      exp: Math.floor(now()) + lifetime,
      refresh: tokens.refresh_token ?? previousRefresh,
    };
    store.setItem(KEY_TOKEN, JSON.stringify(memory));
    return memory;
  }

  function load(): StoredToken | undefined {
    if (memory) return memory;
    const raw = store.getItem(KEY_TOKEN);
    if (!raw) return undefined;
    try {
      memory = JSON.parse(raw) as StoredToken;
    } catch {
      store.removeItem(KEY_TOKEN);
    }
    return memory;
  }

  async function refresh(current: StoredToken): Promise<StoredToken> {
    if (!current.refresh) throw new Error("session expired: login required");
    const as = await discover();
    const response = await oauth.refreshTokenGrantRequest(as, client, oauth.None(), current.refresh, {
      ...httpOptions,
      additionalParameters: { resource: config.webUrl },
    });
    const tokens = await oauth.processRefreshTokenResponse(as, client, response);
    return persist(tokens, current.refresh);
  }

  async function buildAuthorizationUrl(linkCode?: string): Promise<URL> {
    const as = await discover();
    if (!as.authorization_endpoint) throw new Error("issuer has no authorization_endpoint");
    const verifier = oauth.generateRandomCodeVerifier();
    const pending: PendingAuth = { state: oauth.generateRandomState(), verifier };
    if (linkCode) pending.linkCode = linkCode;
    store.setItem(KEY_PENDING, JSON.stringify(pending));
    const url = new URL(as.authorization_endpoint);
    url.searchParams.set("client_id", CLIENT_ID);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("scope", SCOPE);
    url.searchParams.set("state", pending.state);
    url.searchParams.set("code_challenge", await oauth.calculatePKCECodeChallenge(verifier));
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("resource", config.webUrl);
    return url;
  }

  async function handleCallback(currentUrl = window.location.href): Promise<{ linkCode?: string }> {
    const raw = store.getItem(KEY_PENDING);
    if (!raw) throw new Error("no pending login");
    const pending = JSON.parse(raw) as PendingAuth;
    store.removeItem(KEY_PENDING);
    const as = await discover();
    const params = oauth.validateAuthResponse(as, client, new URL(currentUrl), pending.state);
    const response = await oauth.authorizationCodeGrantRequest(
      as,
      client,
      oauth.None(),
      params,
      redirectUri,
      pending.verifier,
      { ...httpOptions, additionalParameters: { resource: config.webUrl } },
    );
    persist(await oauth.processAuthorizationCodeResponse(as, client, response));
    return pending.linkCode ? { linkCode: pending.linkCode } : {};
  }

  async function getToken(): Promise<string> {
    let current = load();
    if (!current) throw new Error("not logged in");
    if (current.exp - now() < REFRESH_MARGIN_S) current = await refresh(current);
    return current.token;
  }

  return {
    buildAuthorizationUrl,
    async login(linkCode) {
      redirect((await buildAuthorizationUrl(linkCode)).toString());
    },
    handleCallback,
    getToken,
    hasSession: () => load() !== undefined,
  };
}

let defaultAuth: PkceAuth | undefined;
export function getDefaultPkce(): PkceAuth {
  defaultAuth ??= createPkceAuth(webConfig);
  return defaultAuth;
}

/** Link-login finish: after standalone login, binds the token to the code so the iframe poll gets it. */
export async function completeLinkLogin(
  code: string,
  config: WebConfig = webConfig,
  auth: PkceAuth = getDefaultPkce(),
  fetchFn: typeof fetch = (...args) => fetch(...args),
): Promise<void> {
  const token = await auth.getToken();
  const response = await fetchFn(`${config.webUrl}/api/auth/link/${encodeURIComponent(code)}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ token }),
  });
  if (!response.ok) throw new Error(`link login failed: ${response.status}`);
}
