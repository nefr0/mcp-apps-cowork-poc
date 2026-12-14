import { describe, expect, it, vi } from "vitest";
import { makeEnvelope } from "@poc/shared/browser";
import { createInlineChannel, resolveEmbedAssets } from "../src/inline";

describe("inline channel", () => {
  it("delivers shell messages to subscribers and web messages to the sink", async () => {
    const channel = createInlineChannel();
    const received = vi.fn();
    const sink = vi.fn();
    const unsubscribe = channel.bridge.subscribe(received);
    channel.connect(sink);

    channel.deliver(makeEnvelope("token", { jwt: "j", exp: 1 }));
    channel.bridge.post(makeEnvelope("hello", {}));
    channel.bridge.post({ not: "a bridge message" });
    await Promise.resolve();
    expect(received).toHaveBeenCalledTimes(1);
    expect(sink).toHaveBeenCalledTimes(1);
    expect(sink.mock.calls[0]?.[0]).toMatchObject({ type: "hello" });

    unsubscribe();
    channel.deliver(makeEnvelope("token", { jwt: "j", exp: 2 }));
    await Promise.resolve();
    expect(received).toHaveBeenCalledTimes(1);
  });
});

describe("resolveEmbedAssets", () => {
  it("finds the embed entry and collects css from static imports", () => {
    const manifest = {
      "index.html": { file: "assets/main.js", src: "index.html", isEntry: true },
      "src/embed.tsx": {
        file: "assets/embed-1.js",
        src: "src/embed.tsx",
        isEntry: true,
        css: ["assets/embed-1.css"],
        imports: ["_vendor.js"],
      },
      "_vendor.js": { file: "assets/vendor.js", css: ["assets/vendor.css"] },
    };
    expect(resolveEmbedAssets(manifest)).toEqual({
      script: "assets/embed-1.js",
      styles: ["assets/embed-1.css", "assets/vendor.css"],
    });
  });

  it("throws without an embed entry", () => {
    expect(() => resolveEmbedAssets({ "index.html": { file: "a.js", isEntry: true } })).toThrow(/embed/);
  });
});
