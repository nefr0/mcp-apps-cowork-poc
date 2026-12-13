import { expect, structured, test, websiteFrame } from "../stack/fixture.js";

test("set_ui_filters applies in the iframe and is recorded as a user action", async ({ host }) => {
  const opened = structured(await host.openApp("open_sales_console", {}));
  expect(opened.status).toBe("ready");

  const applied = structured(await host.callTool("set_ui_filters", { region: "emea", apply: true }));
  expect(applied.status).toBe("applied");

  const frame = await websiteFrame(host.page);
  await expect(frame.getByLabel(/region/i)).toHaveValue(/emea/i);

  const strip = host.page.frameLocator("[data-testid=app-frame]").locator("#poc-status");
  await expect(strip).toContainText("state: ready");

  const state = structured(await host.callTool("get_ui_state", { source: "user", detail: "summary" }));
  const user = state.user as Array<{ kind: string }>;
  expect(user.some((event) => event.kind === "action")).toBe(true);

  // The status strip must stay free of errors once the filtered data landed.
  await host.page.waitForTimeout(2_000);
  await expect(strip.locator(".poc-error")).toHaveCount(0);
});
