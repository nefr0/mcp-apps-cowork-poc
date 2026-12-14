import type { UploadInfo } from "@poc/shared/browser";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { useTransport } from "../context/transport";
import { summarizeAction } from "../data/actions";
import { buildAttachPayload, listUploads, uploadFile } from "../data/uploads";
import { Icon } from "./Icons";

interface Chip {
  detail: UploadInfo & { excerpt?: string };
  /** Present only for files uploaded in this mount; stored chips have no local bytes. */
  file?: File;
}

const PICKER_BLOCKED = "File picker blocked here. Drag a file onto this box.";

export function UploadButton() {
  const transport = useTransport();
  const [chips, setChips] = useState<Chip[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const standalone = transport.mode === "standalone";

  // The store lives in the API, so chips survive leaving and re-entering the Dashboard tab.
  useEffect(() => {
    let active = true;
    void listUploads(transport).then((stored) => {
      if (!active || !stored) return;
      setChips((current) => {
        const known = new Set(current.map((chip) => chip.detail.id));
        return [...current, ...stored.filter((info) => !known.has(info.id)).map((detail) => ({ detail }))];
      });
    });
    return () => {
      active = false;
    };
  }, [transport]);

  async function take(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const detail = await uploadFile(transport, file);
      setChips((current) => [{ detail, file }, ...current]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  function drop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setOver(false);
    void take(event.dataTransfer.files);
  }

  function browse() {
    try {
      input.current?.click();
    } catch {
      setError(PICKER_BLOCKED);
    }
  }

  async function send(chip: Chip) {
    try {
      transport.attach(await buildAttachPayload(chip.detail, chip.file));
      transport.emit({ kind: "action", summary: summarizeAction("send_file_to_claude", { id: chip.detail.id, name: chip.detail.name }) });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send the file.");
    }
  }

  return (
    <div className="upload">
      <div
        className={over ? "upload-drop upload-drop-over" : "upload-drop"}
        data-testid="upload-drop"
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
      >
        <Icon name="upload" />
        <span>Drop a csv, txt, json, pdf or image (max 5 MB), or</span>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={browse}>
          Choose file
        </button>
        <input
          ref={input}
          type="file"
          hidden
          data-testid="upload-input"
          accept=".csv,.txt,.json,.pdf,.png,.jpg,.jpeg"
          onChange={(event) => {
            void take(event.target.files);
            event.target.value = "";
          }}
        />
      </div>
      {error ? (
        <p className="notice notice-error" role="alert" data-testid="upload-error">
          {error}
        </p>
      ) : null}
      {chips.length > 0 ? (
        <ul className="upload-chips">
          {chips.map((chip) => (
            <li key={chip.detail.id} className="upload-chip" data-testid="upload-chip">
              <span className="upload-chip-name">{chip.detail.name}</span>
              <span className="upload-chip-meta">{chip.detail.summary}</span>
              <button type="button" className="btn btn-quiet" data-testid="upload-send" disabled={standalone} onClick={() => void send(chip)}>
                <Icon name="ask" />
                Send to Claude
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {standalone && chips.length > 0 ? <p className="panel-note">Sending to Claude works only inside Claude.</p> : null}
    </div>
  );
}
