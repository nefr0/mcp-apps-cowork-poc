export type DisplayMode = "inline" | "fullscreen" | "pip";

/** Claude offers inline and fullscreen only. */
export const APP_DISPLAY_MODES: DisplayMode[] = ["inline", "fullscreen"];

/** The slice of the ext-apps `App` the display-mode controller uses. */
export interface DisplayApp {
  getHostContext(): { displayMode?: string | undefined; availableDisplayModes?: string[] | undefined } | undefined;
  requestDisplayMode(params: { mode: DisplayMode }): Promise<{ mode: string }>;
}

function asMode(value: string | undefined): DisplayMode | undefined {
  return APP_DISPLAY_MODES.find((mode) => mode === value);
}

/** Tracks the host display mode and drives the strip toggle. Hosts accept fullscreen only right after a user gesture. */
export class DisplayModeController {
  private current: DisplayMode | undefined;

  constructor(
    private readonly app: DisplayApp,
    private readonly onChange: (mode: DisplayMode | undefined) => void = () => {},
  ) {
    this.current = asMode(app.getHostContext()?.displayMode);
  }

  get mode(): DisplayMode | undefined {
    return this.current;
  }

  /** Call from `onhostcontextchanged` with the partial context the host sent. */
  hostContextChanged(context: { displayMode?: string | undefined }): void {
    const next = asMode(context.displayMode);
    if (next) this.set(next);
  }

  /** Supported unless the host lists its modes and omits this one. */
  private supports(mode: DisplayMode): boolean {
    const available = this.app.getHostContext()?.availableDisplayModes;
    return !available || available.includes(mode);
  }

  /** Resolves to the mode in effect afterwards; a host rejection keeps the old mode. */
  async request(mode: DisplayMode): Promise<DisplayMode | undefined> {
    if (!this.supports(mode)) return this.current;
    try {
      const result = await this.app.requestDisplayMode({ mode });
      const granted = asMode(result.mode);
      if (granted) this.set(granted);
    } catch (error) {
      console.debug("[shell] display mode request failed", mode, String(error));
    }
    return this.current;
  }

  toggle(): Promise<DisplayMode | undefined> {
    return this.request(this.current === "fullscreen" ? "inline" : "fullscreen");
  }

  private set(mode: DisplayMode): void {
    this.current = mode;
    this.onChange(mode);
  }
}

/** Renders "mode: X" plus the toggle into a persistent element of the status strip. */
export function renderDisplayControl(container: HTMLElement, mode: DisplayMode | undefined, onToggle: () => void): void {
  const label = document.createElement("span");
  label.textContent = `display: ${mode ?? "unknown"}`;
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = mode === "fullscreen" ? "Exit fullscreen" : "Fullscreen";
  button.addEventListener("click", onToggle);
  container.replaceChildren(label, button);
}
