// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startResourceTelemetry } from "../src/telemetry";

function fakeEntry(name: string, startTime: number) {
  return { name, startTime, transferSize: 0, encodedBodySize: 10, duration: 5, initiatorType: "script" };
}

describe("resource telemetry", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("posts new resource entries once, every 15 s for a minute", async () => {
    const entries = [fakeEntry("/assets/a.js", 1)];
    vi.spyOn(performance, "getEntriesByType").mockImplementation(() => entries as unknown as PerformanceEntryList);
    const fetchFn = vi.fn(async () => new Response(null, { status: 204 }));
    const stop = startResourceTelemetry({
      getToken: async () => "tok",
      viewId: "v1",
      apiUrl: "https://web.example",
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://web.example/api/telemetry/resources");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");
    const body = JSON.parse(String(init.body));
    expect(body.viewId).toBe("v1");
    expect(body.entries).toEqual([
      { name: "/assets/a.js", transferSize: 0, encodedBodySize: 10, duration: 5, initiatorType: "script" },
    ]);
    entries.push(fakeEntry("/assets/b.js", 2));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String((fetchFn.mock.calls[1] as unknown as [string, RequestInit])[1].body)).entries).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_000);
    const callsAtEnd = fetchFn.mock.calls.length;
    entries.push(fakeEntry("/assets/c.js", 3));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchFn.mock.calls.length).toBe(callsAtEnd);
    stop();
  });
});
