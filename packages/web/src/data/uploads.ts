import { UploadDetail, UploadInfo, type BridgePayload, type Transport } from "@poc/shared/browser";
import { summarizeAction } from "./actions";
import { apiBase } from "./api";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
/** Raw image size that still fits the 1.4 MB base64 limit of the attach message. */
export const MAX_ATTACH_IMAGE_BYTES = 750 * 1024;

const FAILURE_TEXT: Record<number, string> = {
  400: "That file is empty.",
  413: "That file is over 5 MB.",
  415: "That file type is not supported. Use csv, txt, json, pdf, png or jpeg.",
};

export type AttachPayload = BridgePayload<"ui:attach">;

export class UploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UploadError";
  }
}

/** Uploads one file as a raw body, then reports it to the host as a user action. */
export async function uploadFile(transport: Transport, file: File): Promise<UploadDetail> {
  if (file.size > MAX_UPLOAD_BYTES) throw new UploadError(FAILURE_TEXT[413] as string);
  const token = await transport.getToken();
  const query = new URLSearchParams({ name: file.name });
  const response = await fetch(`${apiBase()}/api/uploads?${query.toString()}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": file.type || "application/octet-stream", Accept: "application/json" },
    body: file,
  });
  if (!response.ok) throw new UploadError(FAILURE_TEXT[response.status] ?? `Upload failed (${response.status}).`);
  const detail = UploadDetail.parse(await response.json());
  const { id: uploadId, name, kind, summary } = detail;
  transport.emit({ kind: "action", summary: summarizeAction("file_uploaded", { id: uploadId, name, kind, summary }) });
  return detail;
}

/** Newest first. Undefined when the API cannot be reached, so callers can omit the field. */
export async function listUploads(transport: Transport): Promise<UploadInfo[] | undefined> {
  try {
    const token = await transport.getToken();
    const response = await fetch(`${apiBase()}/api/uploads`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
    if (!response.ok) return undefined;
    return UploadInfo.array().parse(await response.json());
  } catch {
    return undefined;
  }
}

function readBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = () => reject(new UploadError("Could not read the file."));
    reader.readAsDataURL(file);
  });
}

/** Message for the host composer. The image is inlined only when small enough. */
export async function buildAttachPayload(detail: UploadInfo & { excerpt?: string }, file?: File): Promise<AttachPayload> {
  const inlineImage = detail.kind === "image" && file !== undefined && file.size <= MAX_ATTACH_IMAGE_BYTES;
  const note = `I uploaded ${detail.name}: ${detail.summary}.`;
  const payload: AttachPayload = { id: detail.id, name: detail.name, mime: detail.mime, note };
  if (detail.excerpt) payload.excerpt = detail.excerpt;
  if (inlineImage) payload.image = { mimeType: detail.mime, data: await readBase64(file) };
  return payload;
}
