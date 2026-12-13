import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendEvent, buildEventLine, EVENT_LOG } from "../src/tools/event-log.js";

describe("event log", () => {
  it("hashes sub and records report_ui_ready input", () => {
    const line = buildEventLine(
      {
        tool: "report_ui_ready",
        sub: "user-1",
        startedAt: 1000,
        input: { open_id: "o1", viewId: "v1", status: "failed", stage: "boot", reason: "csp", ancestorOrigins: ["https://x"], host: { message: ["text"] }, token: "secret" },
        result: { status: "ok" },
      },
      1250,
    );
    expect(line).toMatchObject({
      tool: "report_ui_ready",
      duration_ms: 250,
      status: "ok",
      stage: "boot",
      reason: "csp",
      viewId: "v1",
      open_id: "o1",
      input: { status: "failed", stage: "boot", ancestorOrigins: ["https://x"], host: { message: ["text"] } },
    });
    expect(String(line.sub)).toMatch(/^[0-9a-f]{8}$/);
    expect(JSON.stringify(line)).not.toContain("secret");
  });

  it("appends one JSON line per call", async () => {
    const dir = await mkdtemp(join(tmpdir(), "evlog-"));
    await appendEvent({ tool: "get_ui_state", sub: "u", startedAt: Date.now(), input: {}, result: { status: "ok" } }, dir);
    await appendEvent({ tool: "get_ui_state", sub: "u", startedAt: Date.now(), input: {}, result: undefined, error: new Error("boom") }, dir);
    const lines = (await readFile(join(dir, EVENT_LOG), "utf8")).trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[1] ?? "")).toMatchObject({ status: "error", error: "boom" });
  });
});
