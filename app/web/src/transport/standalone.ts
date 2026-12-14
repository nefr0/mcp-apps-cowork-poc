import type { Transport, TransportInit } from "@poc/shared/browser";
import { getDefaultPkce, type PkceAuth } from "./pkce";

/** Website opened directly in a browser: own PKCE login, no host bridge. */
export function createStandaloneTransport(auth: PkceAuth = getDefaultPkce()): Transport {
  return {
    mode: "standalone",
    async init(): Promise<TransportInit> {
      return { filters: {} };
    },
    getToken: () => auth.getToken(),
    emit() {},
    onCommand: () => () => {},
    onViewCall: () => () => {},
    ready() {},
    failed() {},
    prompt() {},
    attach() {},
    async callTool(name) {
      throw new Error(`tool ${name} unavailable in standalone mode`);
    },
    openLink(url) {
      window.open(url, "_blank", "noopener");
    },
  };
}
