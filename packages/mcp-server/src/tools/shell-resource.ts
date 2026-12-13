import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { McpServer } from "@modelcontextprotocol/server";
import { RESOURCE_MIME_TYPE, registerAppResource } from "@modelcontextprotocol/ext-apps/server";

export const SHELL_RESOURCE_URI = "ui://sales-console/shell.html";
export const WEB_ORIGIN_META_NAME = "poc-web-origin";

export interface ShellResourceOptions {
  webOrigin: string;
  /** Empty string omits `_meta.ui.domain`. */
  uiDomain: string;
  shellHtmlPath?: string;
}

export const DEFAULT_SHELL_HTML_PATH = fileURLToPath(
  new URL("../../../mcp-shell/dist/index.html", import.meta.url),
);

const NOT_BUILT_HTML =
  "<!doctype html><html><head><meta charset=\"utf-8\"></head><body><p>Sales console shell not built. Run the mcp-shell build.</p></body></html>";

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

export function injectWebOrigin(html: string, webOrigin: string): string {
  const tag = `<meta name="${WEB_ORIGIN_META_NAME}" content="${escapeAttribute(webOrigin)}">`;
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (head) => `${head}${tag}`);
  return `${tag}${html}`;
}

async function readShellHtml(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return NOT_BUILT_HTML;
  }
}

function buildUiMeta(options: ShellResourceOptions) {
  const origins = [options.webOrigin];
  return {
    csp: { frameDomains: origins, connectDomains: origins, resourceDomains: origins },
    prefersBorder: false,
    // Claude-only extension: opens the view in the side panel without a click.
    preferredDisplayMode: "fullscreen",
    ...(options.uiDomain === "" ? {} : { domain: options.uiDomain }),
  };
}

export function registerShellResource(server: McpServer, options: ShellResourceOptions): void {
  const htmlPath = options.shellHtmlPath ?? DEFAULT_SHELL_HTML_PATH;
  const ui = buildUiMeta(options);
  registerAppResource(
    server,
    "sales-console-shell",
    SHELL_RESOURCE_URI,
    { description: "Sales console shell", mimeType: RESOURCE_MIME_TYPE, _meta: { ui } },
    async (uri) => {
      const html = await readShellHtml(htmlPath);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: RESOURCE_MIME_TYPE,
            text: injectWebOrigin(html, options.webOrigin),
            _meta: { ui },
          },
        ],
      };
    },
  );
}
