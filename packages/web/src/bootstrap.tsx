import type { Transport } from "@poc/shared/browser";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { configureApi } from "./data/api";
import { startResourceTelemetry } from "./telemetry/index.js";
import { getDefaultPkce } from "./transport/index.js";

export interface AppHandle {
  unmount(): void;
}

function showMessage(root: ReturnType<typeof createRoot>, text: string): void {
  root.render(
    <div className="page narrow">
      <p className="notice" role="status">
        {text}
      </p>
    </div>,
  );
}

function needsLogin(transport: Transport): boolean {
  if (transport.mode !== "standalone") return false;
  return !window.location.pathname.startsWith("/auth/") && !getDefaultPkce().hasSession();
}

/** Boots the website into `element` with an already created transport. */
export async function startApp(element: HTMLElement, transport: Transport, apiBaseUrl: string): Promise<AppHandle> {
  const root = createRoot(element);
  const handle: AppHandle = { unmount: () => root.unmount() };
  configureApi({ baseUrl: apiBaseUrl });
  try {
    if (needsLogin(transport)) {
      showMessage(root, "Redirecting to sign in…");
      await getDefaultPkce().login();
      return handle;
    }
    const init = await transport.init();
    startResourceTelemetry({ getToken: () => transport.getToken(), viewId: init.viewId, apiUrl: apiBaseUrl });
    root.render(<App transport={transport} init={init} />);
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : "start failed";
    transport.failed("site_loaded", reason);
    showMessage(root, `Could not start: ${reason}`);
  }
  return handle;
}
