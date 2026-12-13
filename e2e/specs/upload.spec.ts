import { fileURLToPath } from "node:url";
import { expect, structured, test, textOf, websiteFrame } from "../stack/fixture.js";

const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

interface MessageParams {
  content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
}

test("a csv uploaded in the nested frame reaches model context and the get_uploaded_file tool", async ({ host }) => {
  expect(structured(await host.openApp("open_sales_console", {})).status).toBe("ready");
  const frame = await websiteFrame(host.page);

  await frame.getByTestId("upload-input").setInputFiles(fixture("sample.csv"));
  await expect(frame.getByTestId("upload-chip").filter({ hasText: "sample.csv" }).first()).toBeVisible();
  await expect.poll(async () => textOf(await host.modelContext()), { timeout: 15_000 }).toContain("file_uploaded");

  const result = await host.callTool("get_uploaded_file", { id: "latest", mode: "summary" });
  expect(result.isError).not.toBe(true);
  const read = structured(result) as { status: string; file: { name: string; csv: { columns: string[]; rows: number } } };
  expect(read.status).toBe("ok");
  expect(read.file.name).toBe("sample.csv");
  expect(read.file.csv.columns).toEqual(["region", "product", "units", "revenue"]);
  expect(read.file.csv.rows).toBe(6);
});

test("a png sent to Claude arrives as an image block", async ({ host }) => {
  expect(structured(await host.openApp("open_sales_console", {})).status).toBe("ready");
  const frame = await websiteFrame(host.page);

  await frame.getByTestId("upload-input").setInputFiles(fixture("pixel.png"));
  const chip = frame.getByTestId("upload-chip").filter({ hasText: "pixel.png" }).first();
  await expect(chip).toBeVisible();
  await chip.getByTestId("upload-send").click();

  await expect.poll(async () => (await host.messages()).length).toBe(1);
  const message = (await host.messages())[0] as MessageParams;
  expect(message.content[0]?.type).toBe("text");
  expect(message.content[0]?.text).toContain("get_uploaded_file");
  const image = message.content.at(-1);
  expect(image?.type).toBe("image");
  expect(image?.mimeType).toBe("image/png");
  expect(image?.data?.length).toBeGreaterThan(20);
});

test("uploads survive leaving the dashboard tab", async ({ host }) => {
  expect(structured(await host.openApp("open_sales_console", {})).status).toBe("ready");
  const frame = await websiteFrame(host.page);

  await frame.getByTestId("upload-input").setInputFiles(fixture("sample.csv"));
  await expect(frame.getByTestId("upload-chip").first()).toBeVisible();

  await host.callViewTool("view_navigate", { tab: "orders" });
  await expect(frame.getByTestId("upload-chip")).toHaveCount(0);
  await host.callViewTool("view_navigate", { tab: "dashboard" });
  await expect(frame.getByTestId("upload-chip").filter({ hasText: "sample.csv" }).first()).toBeVisible();
});

test("an oversize file shows upload-error and no chip is added", async ({ host }) => {
  expect(structured(await host.openApp("open_sales_console", {})).status).toBe("ready");
  const frame = await websiteFrame(host.page);

  const before = await frame.getByTestId("upload-chip").count();
  await frame.getByTestId("upload-input").setInputFiles({
    name: "huge.csv",
    mimeType: "text/csv",
    buffer: Buffer.alloc(5 * 1024 * 1024 + 1, "a"),
  });
  await expect(frame.getByTestId("upload-error")).toContainText(/5 MB/);
  await expect(frame.getByTestId("upload-chip")).toHaveCount(before);
});
