import { describe, expect, it } from "vitest";
import { BRIDGE_VER, makeEnvelope, parseEnvelope } from "../src";

const WEB = "https://web.example.test";

describe("bridge", () => {
  it("round-trips an envelope from the expected origin", () => {
    const envelope = makeEnvelope("ready", { stage: "data_ready" }, "m1");
    expect(envelope).toMatchObject({ poc: "bridge", ver: BRIDGE_VER, type: "ready", id: "m1" });
    const parsed = parseEnvelope(JSON.parse(JSON.stringify(envelope)), WEB, WEB);
    expect(parsed).toEqual(envelope);
  });

  it("rejects the wrong origin", () => {
    const envelope = makeEnvelope("hello", {});
    expect(parseEnvelope(envelope, "https://evil.example.test", WEB)).toBeNull();
    expect(parseEnvelope(envelope, `${WEB}/`, WEB)).toBeNull();
    expect(parseEnvelope(envelope, "http://web.example.test", WEB)).toBeNull();
  });

  it("rejects malformed data", () => {
    expect(parseEnvelope(null, WEB, WEB)).toBeNull();
    expect(parseEnvelope("hello", WEB, WEB)).toBeNull();
    expect(parseEnvelope({ poc: "bridge", ver: 2, type: "hello", payload: {} }, WEB, WEB)).toBeNull();
    expect(parseEnvelope({ poc: "bridge", ver: 1, type: "nope", payload: {} }, WEB, WEB)).toBeNull();
    expect(parseEnvelope({ poc: "bridge", ver: 1, type: "ready", payload: { stage: "bogus" } }, WEB, WEB)).toBeNull();
  });

  it("accepts state:event without ts and shell messages", () => {
    const event = makeEnvelope("state:event", { kind: "fetch", summary: "fetch {}" });
    expect(parseEnvelope(event, WEB, WEB)?.type).toBe("state:event");
    const cmd = makeEnvelope("cmd", { id: "c1", kind: "set_filters", filters: { region: "emea" } });
    expect(parseEnvelope(cmd, WEB, WEB)?.type).toBe("cmd");
  });

  it("round-trips view:call and view:result with their id", () => {
    const call = makeEnvelope("view:call", { tool: "view_navigate", args: { tab: "orders" } }, "v1");
    expect(parseEnvelope(JSON.parse(JSON.stringify(call)), WEB, WEB)).toEqual(call);
    const result = makeEnvelope("view:result", { ok: true, result: { route: "/orders" } }, "v1");
    expect(parseEnvelope(JSON.parse(JSON.stringify(result)), WEB, WEB)).toEqual(result);
    const failure = makeEnvelope("view:result", { ok: false, error: "nope" }, "v1");
    expect(parseEnvelope(failure, WEB, WEB)?.type).toBe("view:result");
    expect(parseEnvelope({ poc: "bridge", ver: 1, type: "view:call", payload: { tool: 1 } }, WEB, WEB)).toBeNull();
  });
});
