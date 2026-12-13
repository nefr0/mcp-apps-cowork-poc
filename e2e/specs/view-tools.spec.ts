import { expect, structured, test, websiteFrame } from "../stack/fixture.js";

const VIEW_TOOLS = ["view_click_action", "view_get_state", "view_navigate", "view_set_filters"];

test("the app lists its view tools and the host drives the live screen", async ({ host }) => {
  expect(structured(await host.openApp("open_sales_console", {})).status).toBe("ready");

  const names = (await host.listViewTools()).map((tool) => tool.name).sort();
  expect(names).toEqual(VIEW_TOOLS);

  const frame = await websiteFrame(host.page);

  const navigated = await host.callViewTool("view_navigate", { tab: "orders" });
  expect(navigated.isError).not.toBe(true);
  await expect(frame.getByRole("heading", { name: "Orders", level: 1 })).toBeVisible();

  const filtered = await host.callViewTool("view_set_filters", { region: "emea", apply: true });
  expect(filtered.isError).not.toBe(true);
  await expect(frame.getByLabel(/region/i)).toHaveValue(/emea/i);

  const result = await host.callViewTool("view_get_state", { detail: "summary" });
  expect(result.isError).not.toBe(true);
  const text = (result.content as Array<{ type: string; text: string }>)[0]!.text;
  const state = JSON.parse(text) as { route: string; filters: Record<string, unknown> };
  expect(state.route).toBe("/orders");
  expect(JSON.stringify(state.filters)).toMatch(/emea/i);
});
