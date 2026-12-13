import { BridgeMessage, type BridgeEnvelope } from "@poc/shared/browser";

/** In-process stand-in for postMessage. The inline website uses it via `window.__POC_INLINE_BRIDGE__`. */
export interface InlineBridge {
  post(message: unknown): void;
  subscribe(handler: (message: BridgeEnvelope) => void): () => void;
}

declare global {
  interface Window {
    __POC_INLINE_BRIDGE__?: InlineBridge;
  }
}

export interface InlineChannel {
  bridge: InlineBridge;
  /** Shell to web. */
  deliver(message: BridgeEnvelope): void;
  /** Web to shell: the validated-message sink, normally `relay.handle`. */
  connect(sink: (message: BridgeMessage) => void): void;
}

/**
 * Both directions hop through a microtask so handlers never re-enter the sender,
 * as with postMessage. No origin check: the website runs in the shell's own window.
 */
export function createInlineChannel(): InlineChannel {
  const listeners = new Set<(message: BridgeEnvelope) => void>();
  let sink: ((message: BridgeMessage) => void) | undefined;
  return {
    bridge: {
      post(message) {
        const parsed = BridgeMessage.safeParse(message);
        if (parsed.success) queueMicrotask(() => sink?.(parsed.data));
      },
      subscribe(handler) {
        listeners.add(handler);
        return () => listeners.delete(handler);
      },
    },
    deliver(message) {
      queueMicrotask(() => {
        for (const listener of listeners) listener(message);
      });
    },
    connect(next) {
      sink = next;
    },
  };
}

interface ManifestChunk {
  file: string;
  src?: string;
  css?: string[];
  imports?: string[];
  isEntry?: boolean;
}
type Manifest = Record<string, ManifestChunk>;

export const EMBED_ENTRY_SRC = "src/embed.tsx";

/** Entry file plus the css of the entry and its static imports, in discovery order. */
export function resolveEmbedAssets(manifest: Manifest): { script: string; styles: string[] } {
  const entry = Object.values(manifest).find((chunk) => chunk.isEntry === true && chunk.src === EMBED_ENTRY_SRC);
  if (!entry) throw new Error(`manifest has no entry ${EMBED_ENTRY_SRC}`);
  const styles: string[] = [];
  const seen = new Set<ManifestChunk>();
  const visit = (chunk: ManifestChunk): void => {
    if (seen.has(chunk)) return;
    seen.add(chunk);
    for (const sheet of chunk.css ?? []) if (!styles.includes(sheet)) styles.push(sheet);
    for (const key of chunk.imports ?? []) {
      const child = manifest[key];
      if (child) visit(child);
    }
  };
  visit(entry);
  return { script: entry.file, styles };
}

export interface InlineMountDeps {
  webOrigin: string;
  container: HTMLElement;
  channel: InlineChannel;
  fetchJson?: (url: string) => Promise<Manifest>;
  loadModule?: (url: string) => Promise<{ mount?: (element: HTMLElement) => unknown }>;
}

async function fetchManifest(url: string): Promise<Manifest> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`manifest ${response.status}`);
  return (await response.json()) as Manifest;
}

function loadFromUrl(url: string): Promise<{ mount?: (element: HTMLElement) => unknown }> {
  return import(/* @vite-ignore */ url);
}

/** Loads the website embed entry from the web origin and mounts it into `container`. */
export async function mountInline(deps: InlineMountDeps): Promise<void> {
  const { webOrigin, container, channel } = deps;
  const manifest = await (deps.fetchJson ?? fetchManifest)(`${webOrigin}/.vite/manifest.json`);
  const assets = resolveEmbedAssets(manifest);
  for (const sheet of assets.styles) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = `${webOrigin}/${sheet}`;
    document.head.append(link);
  }
  window.__POC_INLINE_BRIDGE__ = channel.bridge;
  const embed = await (deps.loadModule ?? loadFromUrl)(`${webOrigin}/${assets.script}`);
  if (typeof embed.mount !== "function") throw new Error("embed entry has no mount()");
  embed.mount(container);
}
