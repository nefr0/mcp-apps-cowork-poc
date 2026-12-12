import type { Transport, TransportMode } from "@poc/shared/browser";
import { webConfig } from "./config";
import { createFrameTransport } from "./frame";
import { createInlineTransport } from "./inline";
import { getDefaultPkce } from "./pkce";
import { createStandaloneTransport } from "./standalone";

export { webConfig, readWebConfig, type WebConfig } from "./config";
export { completeLinkLogin, createPkceAuth, getDefaultPkce, type PkceAuth } from "./pkce";
export type { Channel } from "./frame";

export function detectMode(win: Window = window): TransportMode {
  const params = new URLSearchParams(win.location.search);
  if (params.get("mode") === "inline" || win.__POC_INLINE__) return "inline";
  return win.parent !== win ? "iframe" : "standalone";
}

export function createTransport(win: Window = window): Transport {
  const mode = detectMode(win);
  if (mode === "inline") return createInlineTransport(webConfig.webUrl, win);
  if (mode === "iframe") {
    const shellOrigin = new URLSearchParams(win.location.search).get("shell_origin");
    if (!shellOrigin) throw new Error("iframe mode needs ?shell_origin=");
    return createFrameTransport(shellOrigin, webConfig.webUrl, win);
  }
  return createStandaloneTransport(getDefaultPkce());
}
