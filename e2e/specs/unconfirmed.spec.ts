import { expect, structured, test } from "../stack/fixture.js";

test("blocked frames end in failed iframe_no_hello", async ({ host }) => {
  const opened = structured(await host.openApp("open_sales_console", {}, { blockFrames: true }));
  expect(["failed", "unconfirmed"]).toContain(opened.status);
  const final =
    opened.status === "unconfirmed"
      ? structured(await host.callTool("get_ui_status", { wait_ms: 20_000 }))
      : opened;
  expect(final.status).toBe("failed");
  expect(final.reason).toBe("iframe_no_hello");
});
