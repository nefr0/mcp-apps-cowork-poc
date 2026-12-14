import type { TokenIssuer } from "@poc/shared";

const REQUEST_TIMEOUT_MS = 10_000;

export type ApiQuery = Record<string, string | number | boolean | undefined>;

export type ApiResult<T> = { ok: true; data: T } | { ok: false; message: string };

export interface ApiClient {
  get<T>(path: string, sub: string, query?: ApiQuery): Promise<ApiResult<T>>;
}

export interface ApiClientOptions {
  baseUrl: string;
  issuer: Pick<TokenIssuer, "mintApiToken">;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

function buildUrl(baseUrl: string, path: string, query: ApiQuery): string {
  const url = new URL(path, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  return url.toString();
}

function describeError(error: unknown): string {
  if (error instanceof Error && error.name === "TimeoutError") return "API request timed out";
  return error instanceof Error ? `API request failed: ${error.message}` : "API request failed";
}

/** Calls the website API as the user (Bearer API token). Failures become `{ok:false}`, never throw. */
export function createApiClient(options: ApiClientOptions): ApiClient {
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  return {
    async get<T>(path: string, sub: string, query: ApiQuery = {}): Promise<ApiResult<T>> {
      try {
        const token = await options.issuer.mintApiToken(sub);
        const response = await doFetch(buildUrl(options.baseUrl, path, query), {
          headers: { authorization: `Bearer ${token}`, accept: "application/json" },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response.ok) return { ok: false, message: `API ${path} returned HTTP ${response.status}` };
        return { ok: true, data: (await response.json()) as T };
      } catch (error) {
        return { ok: false, message: describeError(error) };
      }
    },
  };
}
