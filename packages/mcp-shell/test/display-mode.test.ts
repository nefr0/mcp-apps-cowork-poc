import { describe, expect, it, vi } from "vitest";
import { DisplayModeController, renderDisplayControl, type DisplayApp } from "../src/display-mode";

function fakeApp(context: ReturnType<DisplayApp["getHostContext"]>, request: DisplayApp["requestDisplayMode"]) {
  return { getHostContext: () => context, requestDisplayMode: vi.fn(request) } satisfies DisplayApp;
}

describe("DisplayModeController", () => {
  it("requests fullscreen and records the granted mode", async () => {
    const app = fakeApp({ displayMode: "inline", availableDisplayModes: ["inline", "fullscreen"] }, async (params) => ({ mode: params.mode }));
    const seen: Array<string | undefined> = [];
    const controller = new DisplayModeController(app, (mode) => seen.push(mode));
    expect(controller.mode).toBe("inline");
    await expect(controller.request("fullscreen")).resolves.toBe("fullscreen");
    expect(app.requestDisplayMode).toHaveBeenCalledWith({ mode: "fullscreen" });
    expect(seen).toEqual(["fullscreen"]);
  });

  it("tries anyway when the host does not list available modes", async () => {
    const app = fakeApp(undefined, async () => ({ mode: "fullscreen" }));
    const controller = new DisplayModeController(app);
    await controller.request("fullscreen");
    expect(app.requestDisplayMode).toHaveBeenCalledTimes(1);
    expect(controller.mode).toBe("fullscreen");
  });

  it("skips the request when the host lacks fullscreen", async () => {
    const app = fakeApp({ displayMode: "inline", availableDisplayModes: ["inline"] }, async (params) => ({ mode: params.mode }));
    const controller = new DisplayModeController(app);
    await expect(controller.request("fullscreen")).resolves.toBe("inline");
    expect(app.requestDisplayMode).not.toHaveBeenCalled();
  });

  it("handles a rejected request and keeps the old mode", async () => {
    const app = fakeApp({ displayMode: "inline" }, async () => {
      throw new Error("denied");
    });
    const controller = new DisplayModeController(app);
    await expect(controller.request("fullscreen")).resolves.toBe("inline");
  });

  it("follows host context changes and toggles back to inline", async () => {
    const app = fakeApp({ displayMode: "inline" }, async (params) => ({ mode: params.mode }));
    const controller = new DisplayModeController(app);
    controller.hostContextChanged({ displayMode: "fullscreen" });
    expect(controller.mode).toBe("fullscreen");
    controller.hostContextChanged({});
    expect(controller.mode).toBe("fullscreen");
    await controller.toggle();
    expect(app.requestDisplayMode).toHaveBeenLastCalledWith({ mode: "inline" });
    expect(controller.mode).toBe("inline");
  });
});

describe("renderDisplayControl", () => {
  it("labels the toggle by mode and wires the click", () => {
    const container = { replaceChildren: vi.fn() } as unknown as HTMLElement;
    const button = { type: "", textContent: "", addEventListener: vi.fn() };
    const label = { textContent: "" };
    vi.stubGlobal("document", { createElement: (tag: string) => (tag === "button" ? button : label) });
    const onToggle = vi.fn();
    renderDisplayControl(container, "fullscreen", onToggle);
    expect(label.textContent).toBe("display: fullscreen");
    expect(button.textContent).toBe("Exit fullscreen");
    expect(button.addEventListener).toHaveBeenCalledWith("click", onToggle);
    vi.unstubAllGlobals();
  });
});
