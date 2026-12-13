import { describe, expect, it } from "vitest";
import {
  APP_ONLY_TOOLS,
  GetUiStateInput,
  GetUiStateResult,
  GetUploadedFileInput,
  GetUploadedFileResult,
  GetUiStatusInput,
  OrdersQuery,
  PollUiCommandsInput,
  QuerySalesDataInput,
  ReportUiReadyInput,
  UploadDetail,
  TOOL_INPUT_SCHEMAS,
  TOOL_NAMES,
  TOOL_RESULT_SCHEMAS,
  TOOL_VISIBILITY,
  VIEW_TOOL_INPUT_SCHEMAS,
  VIEW_TOOL_NAMES,
  ViewClickActionInput,
  ViewGetStateInput,
  ViewNavigateInput,
  ViewSetFiltersInput,
} from "../src";

describe("tool catalogue", () => {
  it("lists 13 tools, 5 app-only", () => {
    expect(TOOL_NAMES).toHaveLength(13);
    expect(new Set(TOOL_NAMES).size).toBe(13);
    expect(TOOL_VISIBILITY.get_uploaded_file).toEqual(["model"]);
    expect([...APP_ONLY_TOOLS]).toEqual([
      "report_ui_ready",
      "mint_ui_token",
      "sync_ui_state",
      "poll_ui_commands",
      "ack_ui_command",
    ]);
    for (const name of TOOL_NAMES) {
      expect(TOOL_INPUT_SCHEMAS[name]).toBeDefined();
      expect(TOOL_RESULT_SCHEMAS[name]).toBeDefined();
      const appOnly = (APP_ONLY_TOOLS as readonly string[]).includes(name);
      expect(TOOL_VISIBILITY[name]).toEqual(appOnly ? ["app"] : expect.arrayContaining(["model"]));
    }
  });
});

describe("input limits", () => {
  it("caps wait_ms at 25000", () => {
    expect(GetUiStatusInput.safeParse({ wait_ms: 25000 }).success).toBe(true);
    expect(GetUiStatusInput.safeParse({ wait_ms: 25001 }).success).toBe(false);
    expect(GetUiStatusInput.safeParse({ wait_ms: -1 }).success).toBe(false);
    expect(PollUiCommandsInput.safeParse({ viewId: "v", wait_ms: 25001 }).success).toBe(false);
    expect(PollUiCommandsInput.safeParse({ viewId: "v", wait_ms: 25000 }).success).toBe(true);
  });

  it("caps limit at 50", () => {
    expect(QuerySalesDataInput.safeParse({ view: "raw", limit: 51 }).success).toBe(false);
    expect(GetUiStateInput.safeParse({ source: "both", detail: "raw", limit: 50 }).success).toBe(true);
    expect(GetUiStateInput.safeParse({ source: "both", detail: "raw", limit: 51 }).success).toBe(false);
  });

  it("applies orders query defaults and rejects unknown enum values", () => {
    expect(OrdersQuery.parse({})).toMatchObject({ page: 1, page_size: 50 });
    expect(OrdersQuery.safeParse({ region: "mars" }).success).toBe(false);
  });
});

describe("view tools", () => {
  it("lists four view tools with an input schema each", () => {
    expect([...VIEW_TOOL_NAMES]).toEqual(["view_navigate", "view_set_filters", "view_get_state", "view_click_action"]);
    expect(Object.keys(VIEW_TOOL_INPUT_SCHEMAS)).toEqual([...VIEW_TOOL_NAMES]);
  });

  it("validates inputs", () => {
    expect(ViewNavigateInput.safeParse({ tab: "orders" }).success).toBe(true);
    expect(ViewNavigateInput.safeParse({ tab: "home" }).success).toBe(false);
    expect(ViewSetFiltersInput.safeParse({ region: "emea", apply: true }).success).toBe(true);
    expect(ViewSetFiltersInput.safeParse({ region: "mars" }).success).toBe(false);
    expect(ViewGetStateInput.safeParse({ detail: "raw" }).success).toBe(true);
    expect(ViewGetStateInput.safeParse({}).success).toBe(false);
    expect(ViewClickActionInput.safeParse({ action: "save_snapshot", label: "q1" }).success).toBe(true);
    expect(ViewClickActionInput.safeParse({ action: "ask_claude" }).success).toBe(false);
  });
});

describe("uploads", () => {
  it("get_uploaded_file input defaults max_bytes and bounds it to 256..32000", () => {
    expect(GetUploadedFileInput.parse({ mode: "text" })).toEqual({ mode: "text", max_bytes: 8000 });
    expect(GetUploadedFileInput.safeParse({ mode: "text", max_bytes: 255 }).success).toBe(false);
    expect(GetUploadedFileInput.safeParse({ mode: "text", max_bytes: 32001 }).success).toBe(false);
    expect(GetUploadedFileInput.safeParse({ mode: "pdf" }).success).toBe(false);
  });

  it("accepts every result status and bounds name, summary and excerpt", () => {
    for (const status of ["ok", "not_found", "too_large", "unsupported", "error"]) {
      expect(GetUploadedFileResult.safeParse({ status }).success).toBe(true);
    }
    expect(GetUploadedFileResult.safeParse({ status: "weird" }).success).toBe(false);
    const base = { id: "u1", name: "a.csv", kind: "csv", mime: "text/csv", size: 1, created_at: 1, summary: "s" };
    expect(UploadDetail.safeParse(base).success).toBe(true);
    expect(UploadDetail.safeParse({ ...base, name: "n".repeat(121) }).success).toBe(false);
    expect(UploadDetail.safeParse({ ...base, summary: "s".repeat(201) }).success).toBe(false);
    expect(UploadDetail.safeParse({ ...base, excerpt: "e".repeat(2001) }).success).toBe(false);
    expect(UploadDetail.safeParse({ ...base, kind: "exe" }).success).toBe(false);
  });

  it("get_ui_state result lists uploads and report_ui_ready takes optional host caps", () => {
    const info = { id: "u1", name: "a.png", kind: "image", mime: "image/png", size: 1, created_at: 1, summary: "s" };
    expect(GetUiStateResult.parse({ status: "ok", uploads: [info] }).uploads).toHaveLength(1);
    const ready = { viewId: "v", status: "pending", stage: "shell_ready" };
    expect(ReportUiReadyInput.safeParse(ready).success).toBe(true);
    const host = { message: ["text", "image"], updateModelContext: ["text"], sandbox: { allow: "x" }, version: { name: "claude" } };
    expect(ReportUiReadyInput.parse({ ...ready, host }).host).toEqual(host);
  });
});
