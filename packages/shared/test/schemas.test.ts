import { describe, expect, it } from "vitest";
import {
  APP_ONLY_TOOLS,
  GetUiStateInput,
  GetUiStatusInput,
  OrdersQuery,
  PollUiCommandsInput,
  QuerySalesDataInput,
  TOOL_INPUT_SCHEMAS,
  TOOL_NAMES,
  TOOL_RESULT_SCHEMAS,
  TOOL_VISIBILITY,
} from "../src";

describe("tool catalogue", () => {
  it("lists 12 tools, 5 app-only", () => {
    expect(TOOL_NAMES).toHaveLength(12);
    expect(new Set(TOOL_NAMES).size).toBe(12);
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
