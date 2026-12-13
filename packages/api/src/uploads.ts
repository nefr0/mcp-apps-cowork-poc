import { randomUUID } from "node:crypto";
import express from "express";
import { parse as parseCsv } from "csv-parse/sync";
import { fileTypeFromBuffer } from "file-type";
import { imageSize } from "image-size";
import { z } from "zod";
import type { GetUploadedFileResult, UploadDetail, UploadInfo, UploadKind } from "@poc/shared";
import "./routes/types";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const MAX_FILES_PER_SUB = 10;
export const MAX_BYTES_PER_SUB = 20 * 1024 * 1024;
/** Raw size that still fits in a 1 MB base64 image block. */
export const IMAGE_BLOCK_MAX_BYTES = 750 * 1024;

const MAX_NAME_CHARS = 120;
const MAX_SUMMARY_CHARS = 200;
const MAX_EXCERPT_CHARS = 2000;
const MAX_CSV_COLUMNS = 20;
const CSV_HEAD_ROWS = 5;
const MAX_CELL_CHARS = 80;
const BINARY_KINDS: Record<string, { kind: UploadKind; label: string }> = {
  "image/png": { kind: "image", label: "PNG image" },
  "image/jpeg": { kind: "image", label: "JPEG image" },
  "application/pdf": { kind: "pdf", label: "PDF" },
};

type Analysis = Pick<UploadDetail, "kind" | "mime" | "summary" | "csv" | "image" | "excerpt">;

interface StoredUpload {
  detail: UploadDetail;
  bytes: Buffer;
}

export interface UploadStoreLimits {
  maxFiles?: number;
  maxBytes?: number;
}

export interface UploadStore {
  add(sub: string, name: string, bytes: Buffer): Promise<UploadDetail | undefined>;
  list(sub: string): UploadInfo[];
  /** `latest` or an id; undefined for unknown ids and ids of other subs. */
  find(sub: string, uploadId: string): StoredUpload | undefined;
}

function cleanName(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const base = (raw.split(/[\\/]/).pop() ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return Array.from(base || "upload").slice(0, MAX_NAME_CHARS).join("");
}

function clip(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join("")}…`;
}

function kilobytes(size: number): string {
  return `${Math.max(1, Math.round(size / 1024))} KB`;
}

function decodeUtf8(bytes: Buffer): string | undefined {
  if (bytes.includes(0)) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

function stripBom(text: string): string {
  return text.startsWith("﻿") ? text.slice(1) : text;
}

function numericStats(rows: string[][], columns: string[]): Record<string, { min: number; max: number; mean: number }> {
  const stats: Record<string, { min: number; max: number; mean: number }> = {};
  columns.forEach((column, index) => {
    const cells = rows.map((row) => (row[index] ?? "").trim()).filter((cell) => cell !== "");
    const values = cells.map(Number);
    if (cells.length === 0 || !values.every(Number.isFinite)) return;
    const sum = values.reduce((total, value) => total + value, 0);
    stats[column] = { min: Math.min(...values), max: Math.max(...values), mean: Number((sum / values.length).toFixed(6)) };
  });
  return stats;
}

function analyzeCsv(text: string, viaName: boolean): Analysis | undefined {
  let table: string[][];
  try {
    table = parseCsv(stripBom(text), { skip_empty_lines: true, relax_column_count: true }) as string[][];
  } catch {
    return undefined;
  }
  const header = table[0];
  if (header === undefined || header.length < (viaName ? 1 : 2)) return undefined;
  const columns = header.slice(0, MAX_CSV_COLUMNS);
  const rows = table.slice(1);
  const head = rows.slice(0, CSV_HEAD_ROWS).map((row) => row.slice(0, MAX_CSV_COLUMNS).map((cell) => clip(cell, MAX_CELL_CHARS)));
  const summary = `CSV, ${rows.length} rows, ${header.length} columns: ${columns.join(", ")}`;
  return {
    kind: "csv",
    mime: "text/csv",
    summary: clip(summary, MAX_SUMMARY_CHARS),
    csv: { columns, rows: rows.length, numeric: numericStats(rows, columns), head },
  };
}

function jsonSummary(value: unknown): string {
  if (Array.isArray(value)) return `JSON array, ${value.length} items`;
  return `JSON object, keys: ${Object.keys(value as object).join(", ")}`;
}

function analyzeJson(text: string): Analysis | undefined {
  try {
    const value: unknown = JSON.parse(stripBom(text));
    if (typeof value !== "object" || value === null) return undefined;
    return { kind: "json", mime: "application/json", summary: clip(jsonSummary(value), MAX_SUMMARY_CHARS) };
  } catch {
    return undefined;
  }
}

function analyzeText(text: string, name: string): Analysis {
  const csvHint = name.toLowerCase().endsWith(".csv") || (text.split("\n", 1)[0] ?? "").includes(",");
  const found = analyzeJson(text) ?? (csvHint ? analyzeCsv(text, name.toLowerCase().endsWith(".csv")) : undefined);
  const lines = text.split("\n").length;
  return { ...(found ?? { kind: "text", mime: "text/plain", summary: `Text, ${lines} lines` }), excerpt: clip(stripBom(text), MAX_EXCERPT_CHARS) };
}

function analyzeBinary(bytes: Buffer, mime: string): Analysis | undefined {
  const known = BINARY_KINDS[mime];
  if (known === undefined) return undefined;
  if (known.kind === "pdf") return { kind: "pdf", mime, summary: `PDF, ${kilobytes(bytes.length)}` };
  try {
    const { width, height } = imageSize(bytes);
    return { kind: "image", mime, summary: `${known.label}, ${width}x${height}`, image: { width, height } };
  } catch {
    return undefined;
  }
}

/** Content decides the type; the client Content-Type and the file extension are never trusted, the name only hints csv vs text. */
export async function analyze(bytes: Buffer, name: string): Promise<Analysis | undefined> {
  const sniffed = await fileTypeFromBuffer(bytes);
  if (sniffed !== undefined) return analyzeBinary(bytes, sniffed.mime);
  const text = decodeUtf8(bytes);
  return text === undefined ? undefined : analyzeText(text, name);
}

export function createUploadStore(limits: UploadStoreLimits = {}): UploadStore {
  const maxFiles = limits.maxFiles ?? MAX_FILES_PER_SUB;
  const maxBytes = limits.maxBytes ?? MAX_BYTES_PER_SUB;
  const bySub = new Map<string, StoredUpload[]>();

  function evict(items: StoredUpload[]): void {
    const total = () => items.reduce((sum, item) => sum + item.bytes.length, 0);
    while (items.length > maxFiles || (items.length > 1 && total() > maxBytes)) items.shift();
  }

  return {
    async add(sub, name, bytes) {
      const cleaned = cleanName(name);
      const analysis = await analyze(bytes, cleaned);
      if (analysis === undefined) return undefined;
      const detail: UploadDetail = { id: randomUUID(), name: cleaned, size: bytes.length, created_at: Date.now(), ...analysis };
      const items = bySub.get(sub) ?? [];
      items.push({ detail, bytes });
      evict(items);
      bySub.set(sub, items);
      return detail;
    },
    list(sub) {
      return (bySub.get(sub) ?? [])
        .map(({ detail }) => toInfo(detail))
        .reverse();
    },
    find(sub, uploadId) {
      const items = bySub.get(sub) ?? [];
      return uploadId === "latest" ? items.at(-1) : items.find((item) => item.detail.id === uploadId);
    },
  };
}

function toInfo(detail: UploadDetail): UploadInfo {
  const { id: uploadId, name, kind, mime, size, created_at, summary } = detail;
  return { id: uploadId, name, kind, mime, size, created_at, summary };
}

function textResult(upload: StoredUpload, maxBytes: number): GetUploadedFileResult {
  const { detail, bytes } = upload;
  if (detail.kind === "pdf" || detail.kind === "image") {
    return { status: "unsupported", file: detail, message: `${detail.kind} files have no text; use mode "summary"${detail.kind === "image" ? ' or "image"' : ""}.` };
  }
  const truncated = bytes.length > maxBytes;
  const text = new TextDecoder().decode(bytes.subarray(0, maxBytes)).replace(/�+$/, "");
  return { status: "ok", file: detail, text: stripBom(text), truncated };
}

function imageResult(upload: StoredUpload): GetUploadedFileResult {
  const { detail, bytes } = upload;
  if (detail.kind !== "image") return { status: "unsupported", file: detail, message: `Not an image (${detail.kind}); use mode "summary" or "text".` };
  if (bytes.length > IMAGE_BLOCK_MAX_BYTES) {
    return { status: "too_large", file: detail, message: `Image is ${kilobytes(bytes.length)}, over the ${kilobytes(IMAGE_BLOCK_MAX_BYTES)} limit for an image block.` };
  }
  return { status: "ok", file: detail, image: { mimeType: detail.mime, data: bytes.toString("base64") } };
}

export function readUpload(upload: StoredUpload, mode: "summary" | "text" | "image", maxBytes: number): GetUploadedFileResult {
  if (mode === "text") return textResult(upload, maxBytes);
  if (mode === "image") return imageResult(upload);
  return { status: "ok", file: upload.detail };
}

const ReadQuery = z.object({
  mode: z.enum(["summary", "text", "image"]).default("summary"),
  max_bytes: z.coerce.number().int().min(256).max(32000).default(8000),
});

function subOf(req: express.Request): string | undefined {
  return req.auth?.sub;
}

const uploadErrorHandler: express.ErrorRequestHandler = (error, _req, res, next) => {
  const type = typeof error === "object" && error !== null && "type" in error ? error.type : undefined;
  if (type === "entity.too.large") res.status(413).json({ error: "too_large", max_bytes: MAX_UPLOAD_BYTES });
  else next(error);
};

function unauthorized(res: express.Response): void {
  res.status(401).json({ error: "unauthorized" });
}

function postUpload(store: UploadStore): express.RequestHandler {
  return async (req, res, next) => {
    try {
      const sub = subOf(req);
      const bytes: unknown = req.body;
      if (sub === undefined) return unauthorized(res);
      if (!Buffer.isBuffer(bytes) || bytes.length === 0) return void res.status(400).json({ error: "empty" });
      const detail = await store.add(sub, typeof req.query.name === "string" ? req.query.name : "", bytes);
      if (detail === undefined) return void res.status(415).json({ error: "unsupported_type" });
      res.status(201).json(detail);
    } catch (error) {
      next(error);
    }
  };
}

function listUploads(store: UploadStore): express.RequestHandler {
  return (req, res) => {
    const sub = subOf(req);
    if (sub === undefined) return unauthorized(res);
    res.json(store.list(sub));
  };
}

function getUpload(store: UploadStore): express.RequestHandler {
  return (req, res) => {
    const sub = subOf(req);
    const query = ReadQuery.safeParse(req.query);
    if (sub === undefined) return unauthorized(res);
    if (!query.success) return void res.status(400).json({ error: "invalid_request" });
    const upload = store.find(sub, String(req.params.id));
    if (upload === undefined) {
      const missing: GetUploadedFileResult = { status: "not_found", message: "No such upload." };
      return void res.status(404).json(missing);
    }
    res.json(readUpload(upload, query.data.mode, query.data.max_bytes));
  };
}

/** In-memory per-user uploads. Mount at /api/uploads behind auth; the raw body parser stays local to this router. */
export function createUploadsRouter(store: UploadStore = createUploadStore()): express.Router {
  const router = express.Router();
  router.post("/", express.raw({ type: "*/*", limit: MAX_UPLOAD_BYTES }), postUpload(store));
  router.get("/", listUploads(store));
  router.get("/:id", getUpload(store));
  router.use(uploadErrorHandler);
  return router;
}
