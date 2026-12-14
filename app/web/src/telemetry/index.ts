import { webConfig } from "../transport/config";

export interface ResourceEntry {
  name: string;
  transferSize: number;
  encodedBodySize: number;
  duration: number;
  initiatorType: string;
}

export interface TelemetryOptions {
  getToken(): Promise<string>;
  viewId?: string | undefined;
  apiUrl?: string;
  intervalMs?: number;
  durationMs?: number;
  fetchFn?: typeof fetch;
}

function toEntry(entry: PerformanceResourceTiming): ResourceEntry {
  return {
    name: entry.name,
    transferSize: entry.transferSize,
    encodedBodySize: entry.encodedBodySize,
    duration: entry.duration,
    initiatorType: entry.initiatorType,
  };
}

/**
 * Posts resource timing (transferSize 0 = cache hit) to the API: once after load, then every
 * 15 s for a minute, plus live via PerformanceObserver. Each entry is sent once. Returns stop().
 */
export function startResourceTelemetry(options: TelemetryOptions): () => void {
  const fetchFn = options.fetchFn ?? ((...args) => fetch(...args));
  const endpoint = `${options.apiUrl ?? webConfig.webUrl}/api/telemetry/resources`;
  const seen = new Set<string>();
  const pending: ResourceEntry[] = [];

  function collect(entries: PerformanceEntryList): void {
    for (const entry of entries) {
      const resource = entry as PerformanceResourceTiming;
      const key = `${resource.name}@${resource.startTime}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pending.push(toEntry(resource));
    }
  }

  async function flush(): Promise<void> {
    collect(performance.getEntriesByType("resource"));
    if (pending.length === 0) return;
    const batch = pending.splice(0);
    try {
      const token = await options.getToken();
      const response = await fetchFn(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ viewId: options.viewId, entries: batch }),
      });
      if (!response.ok) pending.unshift(...batch);
    } catch {
      pending.unshift(...batch);
    }
  }

  const observer = typeof PerformanceObserver === "undefined" ? undefined : new PerformanceObserver((list) => collect(list.getEntries()));
  observer?.observe({ type: "resource", buffered: true });

  const intervalMs = options.intervalMs ?? 15_000;
  const startedAt = Date.now();
  const timer = setInterval(() => {
    void flush();
    if (Date.now() - startedAt >= (options.durationMs ?? 60_000)) clearInterval(timer);
  }, intervalMs);
  if (document.readyState === "complete") void flush();
  else window.addEventListener("load", () => void flush(), { once: true });

  return () => {
    clearInterval(timer);
    observer?.disconnect();
  };
}
