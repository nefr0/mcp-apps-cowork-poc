import { expect, structured, test } from "../stack/fixture.js";

test("inline mode opens and fetches chunks from the website origin", async ({ host }) => {
  const opened = structured(await host.openApp("open_sales_console", { mode: "inline" }));
  expect(opened.status).toBe("ready");

  const log = structured(await host.callTool("get_asset_fetch_log", {}));
  const entries = log.entries as unknown[];
  expect(entries.length).toBeGreaterThan(0);
  expect(entries.some((entry) => JSON.stringify(entry).includes("/assets/"))).toBe(true);
});
