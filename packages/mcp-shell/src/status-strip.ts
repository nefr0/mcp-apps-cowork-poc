import type { ShellStatus } from "./bridge-relay";

/** Small top bar so screenshots show stage, mode and the last error. */
export function renderStatus(strip: HTMLElement, status: ShellStatus): void {
  strip.dataset.state = status.state;
  const display = strip.querySelector(".poc-display");
  strip.replaceChildren(
    ...[`stage: ${status.stage}`, `mode: ${status.mode}`, `state: ${status.state}`].map((text) => {
      const item = document.createElement("span");
      item.textContent = text;
      return item;
    }),
  );
  if (status.error) {
    const error = document.createElement("span");
    error.className = "poc-error";
    error.textContent = status.error;
    strip.append(error);
  }
  if (display) strip.append(display);
}
