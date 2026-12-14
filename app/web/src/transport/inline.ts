import { BridgeMessage, type BridgeEnvelope } from "@poc/shared/browser";
import { createBridgeTransport, type BridgeTransport, type Channel } from "./frame";

/** In-process bridge provided by the shell page when the website runs inline (no iframe). */
export interface InlineBridge {
  post(envelope: BridgeEnvelope): void;
  subscribe(callback: (data: unknown) => void): void | (() => void);
}

declare global {
  interface Window {
    __POC_INLINE__?: boolean;
    __POC_INLINE_BRIDGE__?: InlineBridge;
  }
}

export function createInlineChannel(bridge: InlineBridge): Channel {
  return {
    send: (envelope) => bridge.post(envelope),
    onMessage(callback) {
      const stop = bridge.subscribe((data) => {
        const parsed = BridgeMessage.safeParse(data);
        if (parsed.success) callback(parsed.data);
      });
      return stop ?? (() => {});
    },
  };
}

export function createInlineTransport(webUrl: string, win: Window = window): BridgeTransport {
  const bridge = win.__POC_INLINE_BRIDGE__;
  if (!bridge) throw new Error("inline mode needs window.__POC_INLINE_BRIDGE__ from the shell");
  return createBridgeTransport(createInlineChannel(bridge), { mode: "inline", webUrl });
}
