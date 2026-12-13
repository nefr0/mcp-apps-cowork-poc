import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GetUploadedFileResult, UploadDetail, UploadInfo } from "@poc/shared";
import { z } from "zod";
import { createUploadStore, IMAGE_BLOCK_MAX_BYTES, MAX_UPLOAD_BYTES } from "../src/uploads";
import { startHarness, type Harness } from "./helpers";

/** 1x1 transparent PNG. */
const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const CSV = "region,units,price,note\nemea,10,2.5,first\napac,20,3.5,second\nna,30,4.5,third\nlatam,40,5.5,fourth\nemea,50,6.5,fifth\napac,60,7.5,sixth\n";

let harness: Harness;
let tokenA: string;
let tokenB: string;

beforeAll(async () => {
  harness = await startHarness();
  tokenA = await harness.signIdp({ sub: "user-a" });
  tokenB = await harness.signIdp({ sub: "user-b" });
});
afterAll(() => harness.close());

function upload(body: Uint8Array | string, name: string, options: { token?: string; type?: string } = {}) {
  return fetch(`${harness.base}/api/uploads?name=${encodeURIComponent(name)}`, {
    method: "POST",
    headers: { authorization: `Bearer ${options.token ?? tokenA}`, "content-type": options.type ?? "application/octet-stream" },
    body: typeof body === "string" ? body : Buffer.from(body),
  });
}

function get(path: string, token = tokenA) {
  return fetch(`${harness.base}/api/uploads${path}`, { headers: { authorization: `Bearer ${token}` } });
}

describe("POST /api/uploads", () => {
  it("summarizes a csv: columns, row count, numeric stats, 5 head rows", async () => {
    const res = await upload(CSV, "sales.csv", { type: "text/csv" });
    expect(res.status).toBe(201);
    const detail = UploadDetail.parse(await res.json());
    expect(detail.kind).toBe("csv");
    expect(detail.csv?.columns).toEqual(["region", "units", "price", "note"]);
    expect(detail.csv?.rows).toBe(6);
    expect(detail.csv?.numeric).toEqual({
      units: { min: 10, max: 60, mean: 35 },
      price: { min: 2.5, max: 7.5, mean: 5 },
    });
    expect(detail.csv?.head).toHaveLength(5);
    expect(detail.csv?.head[0]).toEqual(["emea", "10", "2.5", "first"]);
  });

  it("decides by content, not by the client Content-Type or name", async () => {
    const res = await upload(PIXEL_PNG, "data.csv", { type: "text/csv" });
    expect(res.status).toBe(201);
    const detail = UploadDetail.parse(await res.json());
    expect(detail).toMatchObject({ kind: "image", mime: "image/png", image: { width: 1, height: 1 } });
  });

  it("classifies json and plain text", async () => {
    const json = UploadDetail.parse(await (await upload('{"a":1,"b":2}', "x.txt")).json());
    expect(json).toMatchObject({ kind: "json", summary: "JSON object, keys: a, b" });
    const text = UploadDetail.parse(await (await upload("hello\nworld", "note.md")).json());
    expect(text).toMatchObject({ kind: "text", excerpt: "hello\nworld" });
  });

  it("stores a pdf with a size-only summary", async () => {
    const pdf = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(2048, 0x20), Buffer.from("\n%%EOF\n")]);
    const res = await upload(pdf, "doc.pdf");
    expect(res.status).toBe(201);
    expect(UploadDetail.parse(await res.json())).toMatchObject({ kind: "pdf", mime: "application/pdf" });
  });

  it("415 for executables and other binary", async () => {
    const exe = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(62, 0), Buffer.from([0x80, 0x00, 0x00, 0x00]), Buffer.alloc(64, 0)]);
    expect((await upload(exe, "tool.csv", { type: "text/csv" })).status).toBe(415);
    expect((await upload(Buffer.from([0xff, 0xfe, 0xfd, 0x80]), "x.txt")).status).toBe(415);
  });

  it("413 above 5 MB and 400 when empty", async () => {
    expect(MAX_UPLOAD_BYTES).toBe(5 * 1024 * 1024);
    const huge = Buffer.alloc(MAX_UPLOAD_BYTES + 1, 0x61);
    const res = await upload(huge, "huge.txt");
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ error: "too_large" });
    expect((await upload("", "empty.txt")).status).toBe(400);
  });

  it("401 without a token", async () => {
    const res = await fetch(`${harness.base}/api/uploads?name=a.txt`, { method: "POST", body: "hi" });
    expect(res.status).toBe(401);
  });
});

describe("GET /api/uploads", () => {
  it("lists newest first and scopes by sub", async () => {
    await upload("first note", "first.txt", { token: tokenB });
    const last = UploadDetail.parse(await (await upload("second note", "second.txt", { token: tokenB })).json());
    const list = z.array(UploadInfo).parse(await (await get("", tokenB)).json());
    expect(list.map((item) => item.name).slice(0, 2)).toEqual(["second.txt", "first.txt"]);
    expect(list[0]?.id).toBe(last.id);
    expect(list.every((item) => !("excerpt" in item))).toBe(true);
    const other = z.array(UploadInfo).parse(await (await get("", tokenA)).json());
    expect(other.some((item) => item.id === last.id)).toBe(false);
  });

  it("404 when sub B reads sub A's id", async () => {
    const mine = UploadDetail.parse(await (await upload("private", "mine.txt")).json());
    expect((await get(`/${mine.id}`)).status).toBe(200);
    const res = await get(`/${mine.id}`, tokenB);
    expect(res.status).toBe(404);
    expect(GetUploadedFileResult.parse(await res.json()).status).toBe("not_found");
  });

  it("latest returns the newest upload of the caller", async () => {
    const created = UploadDetail.parse(await (await upload("newest one", "newest.txt")).json());
    const result = GetUploadedFileResult.parse(await (await get("/latest")).json());
    expect(result).toMatchObject({ status: "ok", file: { id: created.id } });
  });

  it("text mode cuts at max_bytes and flags truncation", async () => {
    const created = UploadDetail.parse(await (await upload("x".repeat(1000), "long.txt")).json());
    const result = GetUploadedFileResult.parse(await (await get(`/${created.id}?mode=text&max_bytes=256`)).json());
    expect(result.status).toBe("ok");
    expect(result.text).toHaveLength(256);
    expect(result.truncated).toBe(true);
  });

  it("image mode returns base64 for small images and too_large above 750 KB", async () => {
    const small = UploadDetail.parse(await (await upload(PIXEL_PNG, "pixel.png")).json());
    const smallRead = GetUploadedFileResult.parse(await (await get(`/${small.id}?mode=image`)).json());
    expect(smallRead).toMatchObject({ status: "ok", image: { mimeType: "image/png", data: PIXEL_PNG.toString("base64") } });

    const pad = Buffer.alloc(800 * 1024, 0);
    const big = Buffer.concat([PIXEL_PNG, pad]);
    expect(big.length).toBeGreaterThan(IMAGE_BLOCK_MAX_BYTES);
    const bigDetail = UploadDetail.parse(await (await upload(big, "big.png")).json());
    const result = GetUploadedFileResult.parse(await (await get(`/${bigDetail.id}?mode=image`)).json());
    expect(result.status).toBe("too_large");
    expect(result.image).toBeUndefined();
    expect(result.file?.image).toEqual({ width: 1, height: 1 });
  });

  it("unsupported mode for the kind, and 400 on bad query", async () => {
    const pdf = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(512, 0x20), Buffer.from("\n%%EOF\n")]);
    const created = UploadDetail.parse(await (await upload(pdf, "doc.pdf")).json());
    const result = GetUploadedFileResult.parse(await (await get(`/${created.id}?mode=text`)).json());
    expect(result.status).toBe("unsupported");
    expect((await get(`/${created.id}?mode=bogus`)).status).toBe(400);
    expect((await get(`/${created.id}?max_bytes=10`)).status).toBe(400);
  });
});

describe("upload store limits", () => {
  it("evicts the oldest beyond max files and max bytes", async () => {
    const store = createUploadStore({ maxFiles: 3, maxBytes: 20 });
    for (const name of ["a", "b", "c", "d"]) await store.add("u", `${name}.txt`, Buffer.from(name.repeat(5)));
    expect(store.list("u").map((item) => item.name)).toEqual(["d.txt", "c.txt", "b.txt"]);
    await store.add("u", "e.txt", Buffer.from("e".repeat(10)));
    expect(store.list("u").map((item) => item.name)).toEqual(["e.txt", "d.txt", "c.txt"]);
    await store.add("u", "f.txt", Buffer.from("f".repeat(15)));
    expect(store.list("u").map((item) => item.name)).toEqual(["f.txt"]);
  });

  it("cleans names: basename, control chars, length", async () => {
    const store = createUploadStore();
    const detail = await store.add("u", `../../etc/${"n".repeat(300)}\u0007.txt`, Buffer.from("x"));
    expect(detail?.name).toHaveLength(120);
    expect(detail?.name.startsWith("nnn")).toBe(true);
  });
});
