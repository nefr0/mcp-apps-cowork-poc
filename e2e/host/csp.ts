import type { McpUiResourceCsp } from "@modelcontextprotocol/ext-apps/app-bridge";

function sources(base: string[], extra: string[] | undefined): string {
  return [...base, ...(extra ?? [])].join(" ");
}

/** CSP for an app resource, mirroring the MCP Apps sandbox defaults plus declared domains. */
export function buildAppCsp(csp: McpUiResourceCsp | undefined, blockFrames = false): string {
  const resourceDomains = csp?.resourceDomains;
  const frameDomains = csp?.frameDomains ?? [];
  const frameSrc = blockFrames || frameDomains.length === 0 ? "'none'" : frameDomains.join(" ");
  const baseUri = csp?.baseUriDomains?.length ? csp.baseUriDomains.join(" ") : "'self'";
  return [
    "default-src 'none'",
    `script-src ${sources(["'self'", "'unsafe-inline'"], resourceDomains)}`,
    `style-src ${sources(["'self'", "'unsafe-inline'"], resourceDomains)}`,
    `img-src ${sources(["'self'", "data:", "blob:"], resourceDomains)}`,
    `font-src ${sources(["'self'", "data:"], resourceDomains)}`,
    `media-src ${sources(["'self'", "data:"], resourceDomains)}`,
    `connect-src ${sources(["'self'"], csp?.connectDomains)}`,
    `frame-src ${frameSrc}`,
    `base-uri ${baseUri}`,
  ].join("; ");
}
