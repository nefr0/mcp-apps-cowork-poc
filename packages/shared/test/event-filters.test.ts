import { describe, expect, it } from "vitest";
import { eventFilters } from "../src/browser";

describe("eventFilters", () => {
  it("reads applied and draft filters from the event body", () => {
    expect(eventFilters('action {"action":"filters_applied","filters":{"region":"emea"},"draft":{"region":"emea"}}')).toEqual({
      applied: { region: "emea" },
      draft: { region: "emea" },
    });
  });

  it("reads a draft-only event", () => {
    expect(eventFilters('action {"action":"filters_draft","draft":{"status":"paid"}}')).toEqual({ draft: { status: "paid" } });
  });

  it("returns nothing for bodiless, malformed or invalid events", () => {
    expect(eventFilters("fetch orders 1")).toEqual({});
    expect(eventFilters('action {"filters":')).toEqual({});
    expect(eventFilters('action {"filters":{"region":"mars"}}')).toEqual({});
    expect(eventFilters("action [1]")).toEqual({});
  });
});
