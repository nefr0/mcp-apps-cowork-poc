import { expect, structured, test } from "../stack/fixture.js";

test("open_sales_console reports ready at data_ready", async ({ host }) => {
  const result = await host.openApp("open_sales_console", {});
  const status = structured(result);
  expect(status.status).toBe("ready");
  expect(status.stage).toBe("data_ready");
});
