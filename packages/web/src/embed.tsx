import { startApp, type AppHandle } from "./bootstrap";
import { createTransport } from "./transport/index.js";

/** Inline mode entry: the shell page loads this script and mounts the website into `element`. */
export async function mount(element: HTMLElement): Promise<AppHandle> {
  window.__POC_INLINE__ = true;
  const websiteOrigin = new URL(import.meta.url).origin;
  return startApp(element, createTransport(), websiteOrigin);
}
