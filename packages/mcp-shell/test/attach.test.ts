import { describe, expect, it } from "vitest";
import { buildAttachContent, type AttachPayload } from "../src/attach";

const BASE: AttachPayload = { id: "up-1", name: "sales q1.csv", mime: "text/csv", note: "I uploaded sales q1.csv" };
const IMAGE: AttachPayload = { ...BASE, name: "pixel.png", mime: "image/png", image: { mimeType: "image/png", data: "AAAA" } };

describe("buildAttachContent", () => {
  it("falls back to text with the id when the host reports only text", () => {
    const blocks = buildAttachContent({ text: {} }, { ...IMAGE, excerpt: "a,b" });
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ type: "text", text: expect.stringContaining("up-1") });
    expect(JSON.stringify(blocks)).toContain("get_uploaded_file");
  });

  it("adds the image block when the host accepts images", () => {
    const blocks = buildAttachContent({ text: {}, image: {} }, IMAGE);
    expect(blocks.map((block) => block.type)).toEqual(["text", "image"]);
    expect(blocks[1]).toEqual({ type: "image", data: "AAAA", mimeType: "image/png" });
  });

  it("adds a resource block with the excerpt when the host accepts resources", () => {
    const blocks = buildAttachContent({ resource: {} }, { ...BASE, excerpt: "a,b\n1,2" });
    expect(blocks[1]).toEqual({
      type: "resource",
      resource: { uri: "upload://up-1/sales%20q1.csv", mimeType: "text/csv", text: "a,b\n1,2" },
    });
  });

  it("stays text-only when the host reported nothing", () => {
    expect(buildAttachContent(undefined, IMAGE)).toHaveLength(1);
  });

  it("stays text-only for a resource host when there is no excerpt", () => {
    expect(buildAttachContent({ resource: {} }, BASE)).toHaveLength(1);
  });
});
