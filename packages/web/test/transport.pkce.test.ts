// @vitest-environment node
// node env: jsdom realm breaks WebCrypto Uint8Array checks in oauth4webapi.
import { describe, expect, it, vi } from "vitest";
import { completeLinkLogin, createPkceAuth } from "../src/transport/pkce";
import { readWebConfig } from "../src/transport/config";

const AUTH = "https://auth.example";
const WEB = "https://web.example";
function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, value),
  };
}

const config = { authUrl: AUTH, webUrl: WEB };

function discoveryFetch(extra?: (url: string, init?: RequestInit) => Response | undefined) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const custom = extra?.(url, init);
    if (custom) return custom;
    if (url.includes("/.well-known/")) {
      return Response.json({
        issuer: AUTH,
        authorization_endpoint: `${AUTH}/auth`,
        token_endpoint: `${AUTH}/token`,
        jwks_uri: `${AUTH}/jwks`,
        code_challenge_methods_supported: ["S256"],
      });
    }
    return new Response("unexpected", { status: 500 });
  });
}

describe("pkce", () => {
  it("builds S256 authorization URL with resource, scope and stores state+verifier", async () => {
    const storage = memoryStorage();
    const fetchFn = discoveryFetch();
    const auth = createPkceAuth(config, { fetchFn: fetchFn as unknown as typeof fetch, storage, origin: WEB });
    const url = await auth.buildAuthorizationUrl("code-1");
    expect(url.origin + url.pathname).toBe(`${AUTH}/auth`);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toMatch(/^[\w-]{43}$/);
    expect(url.searchParams.get("resource")).toBe(WEB);
    expect(url.searchParams.get("client_id")).toBe("web-spa");
    expect(url.searchParams.get("redirect_uri")).toBe(`${WEB}/auth/callback`);
    expect(url.searchParams.get("scope")).toBe("openid profile offline_access");
    const pending = JSON.parse(storage.getItem("poc.pkce")!);
    expect(pending.state).toBe(url.searchParams.get("state"));
    expect(pending.verifier.length).toBeGreaterThanOrEqual(43);
    expect(pending.linkCode).toBe("code-1");
  });

  it("login redirects to the authorization URL", async () => {
    const redirect = vi.fn();
    const auth = createPkceAuth(config, {
      fetchFn: discoveryFetch() as unknown as typeof fetch,
      storage: memoryStorage(),
      origin: WEB,
      redirect,
    });
    await auth.login();
    expect(String(redirect.mock.calls[0]?.[0])).toContain("code_challenge_method=S256");
  });

  it("callback rejects a state mismatch", async () => {
    const auth = createPkceAuth(config, {
      fetchFn: discoveryFetch() as unknown as typeof fetch,
      storage: memoryStorage(),
      origin: WEB,
    });
    await auth.buildAuthorizationUrl();
    await expect(auth.handleCallback(`${WEB}/auth/callback?code=x&state=wrong`)).rejects.toThrow();
  });

  it("getToken without session throws; completeLinkLogin posts token", async () => {
    const auth = createPkceAuth(config, { storage: memoryStorage(), origin: WEB });
    await expect(auth.getToken()).rejects.toThrow("not logged in");
    const post = vi.fn(async () => new Response(null, { status: 204 }));
    await completeLinkLogin(
      "abc",
      config,
      { ...auth, getToken: async () => "tok" },
      post as unknown as typeof fetch,
    );
    const [url, init] = post.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${WEB}/api/auth/link/abc`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ token: "tok" });
  });

  it("web config falls back to origin", () => {
    expect(readWebConfig({}, "http://x:1/")).toEqual({ authUrl: "http://x:1", webUrl: "http://x:1" });
    expect(readWebConfig({ VITE_AUTH_URL: "https://a/", VITE_WEB_URL: "https://w" }, "http://x")).toEqual({
      authUrl: "https://a",
      webUrl: "https://w",
    });
  });
});
