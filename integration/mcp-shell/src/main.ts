import { App } from "@modelcontextprotocol/ext-apps";
import { parseEnvelope, type BridgeEnvelope } from "@poc/shared/browser";
import { BridgeRelay, type ShellStatus } from "./bridge-relay";
import { APP_DISPLAY_MODES, DisplayModeController, renderDisplayControl } from "./display-mode";
import { createInlineChannel, mountInline } from "./inline";
import { renderStatus } from "./status-strip";
import { registerViewTools } from "./view-tools";

const DEV_WEB_ORIGIN = "http://localhost:8811";
const SHELL_INFO = { name: "poc-sales-console-shell", version: "0.0.0" };

function readWebOrigin(): string {
  const content = document.querySelector<HTMLMetaElement>('meta[name="poc-web-origin"]')?.content?.trim();
  return new URL(content || DEV_WEB_ORIGIN).origin;
}

function mustFind(selector: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`missing ${selector}`);
  return element;
}

function createIframe(webOrigin: string, viewId: string): HTMLIFrameElement {
  const frame = document.createElement("iframe");
  const query = new URLSearchParams({ embed: "1", shell_origin: location.origin, v: viewId });
  frame.src = `${webOrigin}/?${query.toString()}`;
  frame.title = "Sales console";
  return frame;
}

async function run(): Promise<void> {
  const webOrigin = readWebOrigin();
  const strip = mustFind("#poc-status");
  const stage = mustFind("#poc-stage");
  const viewId = crypto.randomUUID();
  const app = new App(SHELL_INFO, { availableDisplayModes: APP_DISPLAY_MODES, tools: { listChanged: true } });
  const displayBox = document.createElement("span");
  displayBox.className = "poc-display";
  strip.append(displayBox);
  const display = new DisplayModeController(app, (mode) =>
    renderDisplayControl(displayBox, mode, () => void display.toggle()),
  );
  const channel = createInlineChannel();
  let frame: HTMLIFrameElement | undefined;
  let sendToWeb: (message: BridgeEnvelope) => void = () => {};

  const relay = new BridgeRelay(
    {
      app,
      postToWeb: (message) => sendToWeb(message),
      now: () => Date.now(),
      onStatus: (status: ShellStatus) => renderStatus(strip, status),
    },
    { viewId, ancestorOrigins: Array.from(location.ancestorOrigins ?? []) },
  );

  registerViewTools(app, relay, display);

  // Handlers first: the host may push tool input right after the handshake.
  app.ontoolinput = (params) => relay.setToolInput(params.arguments);
  app.ontoolresult = (params) => console.debug("[shell] tool result", params.isError === true);
  app.onhostcontextchanged = (context) => display.hostContextChanged(context);
  app.onteardown = async () => {
    relay.stop();
    frame?.remove();
    return {};
  };

  window.addEventListener("message", (event) => {
    if (!frame || event.source !== frame.contentWindow) return;
    const message = parseEnvelope(event.data, event.origin, webOrigin);
    if (message) relay.handle(message);
  });

  await app.connect();
  // Fullscreen needs a user gesture in the host, so only the toggle button requests it.
  renderDisplayControl(displayBox, display.mode, () => void display.toggle());
  const mode = await relay.start();
  if (mode === "inline") {
    sendToWeb = channel.deliver;
    channel.connect((message) => relay.handle(message));
    await mountInline({ webOrigin, container: stage, channel }).catch((error: unknown) => {
      relay.reportFailure("site_loaded", "inline_mount_failed");
      throw error;
    });
    return;
  }
  frame = createIframe(webOrigin, viewId);
  sendToWeb = (message) => frame?.contentWindow?.postMessage(message, webOrigin);
  stage.append(frame);
}

run().catch((error: unknown) => {
  const strip = document.querySelector<HTMLElement>("#poc-status");
  if (strip) renderStatus(strip, { stage: "error", mode: "iframe", state: "failed", error: String(error) });
});
