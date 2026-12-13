import { expect, structured, test, textOf, websiteFrame } from "../stack/fixture.js";

const CONTEXT_LIMIT_BYTES = 1500;

test("model context stays small and Ask Claude sends one message", async ({ host }) => {
  expect(structured(await host.openApp("open_sales_console", {})).status).toBe("ready");

  await expect.poll(async () => textOf(await host.modelContext()), { timeout: 15_000 }).toMatch(/revenue|orders|kpi/i);
  const text = textOf(await host.modelContext());
  expect(Buffer.byteLength(text)).toBeLessThanOrEqual(CONTEXT_LIMIT_BYTES);
  expect(text).toMatch(/filter/i);

  expect(await host.messages()).toHaveLength(0);
  const frame = await websiteFrame(host.page);
  await frame.getByRole("button", { name: /ask claude/i }).click();
  await expect.poll(async () => (await host.messages()).length).toBe(1);
});
