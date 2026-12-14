export interface WebConfig {
  authUrl: string;
  webUrl: string;
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

export function readWebConfig(
  env: Partial<Record<string, string>>,
  fallbackOrigin: string,
): WebConfig {
  return {
    authUrl: trimSlash(env.VITE_AUTH_URL || fallbackOrigin),
    webUrl: trimSlash(env.VITE_WEB_URL || fallbackOrigin),
  };
}

const fallbackOrigin = typeof window === "undefined" ? "http://localhost:8811" : window.location.origin;

/** Built-time VITE_* values with same-origin fallback (website is served by the API). */
export const webConfig: WebConfig = readWebConfig(import.meta.env, fallbackOrigin);
