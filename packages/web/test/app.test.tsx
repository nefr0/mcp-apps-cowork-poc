import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App, createQueryClient } from "../src/App";
import { configureApi } from "../src/data/api";
import { FakeTransport } from "./fake-transport";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function answer(url: URL): Response {
  const path = url.pathname;
  if (path === "/api/me") return jsonResponse({ sub: "alice", name: "Alice Doe" });
  if (path === "/api/orders") {
    return jsonResponse({
      rows: [{ id: "o-1", date: "2026-01-02", region: "emea", category: "software", status: "paid", product_id: "p1", customer: "Acme", quantity: 2, amount: 120 }],
      page: 1,
      page_size: 10,
      total: url.searchParams.get("region") === "apac" ? 7 : 42,
    });
  }
  if (path === "/api/stats") {
    const group = url.searchParams.get("group_by");
    const groups = group === "month" ? [{ key: "2026-01", value: 100, count: 1 }, { key: "2026-02", value: 150, count: 2 }] : group === "region" ? [{ key: "emea", value: 200, count: 2 }, { key: "na", value: 50, count: 1 }] : [];
    return jsonResponse({ metric: "revenue", group_by: group ?? undefined, total: 250, count: 3, groups });
  }
  if (path === "/api/actions/apply") return jsonResponse({ status: "applied", filters: {}, matched: 3, revenue: 300, avg_order: 100, growth_pct: 0, projected_revenue: 300 });
  return jsonResponse({ error: "not_found" }, 404);
}

let calls: URL[];

function fetchedWith(path: string, key: string, value: string): boolean {
  return calls.some((url) => url.pathname === path && url.searchParams.get(key) === value);
}

async function renderApp(transport: FakeTransport) {
  render(<App transport={transport} init={{ viewId: "view-1", filters: {} }} queryClient={createQueryClient()} />);
  await screen.findByText("Alice Doe");
  await screen.findByText("Acme");
}

beforeEach(() => {
  calls = [];
  window.history.replaceState({}, "", "/");
  configureApi({ baseUrl: "" });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
    calls.push(url);
    return answer(url);
  }));
});

describe("website app", () => {
  it("reports data_ready once the user and first orders page loaded", async () => {
    const transport = new FakeTransport();
    await renderApp(transport);
    await waitFor(() => expect(transport.ready).toHaveBeenCalledWith("data_ready"));
    expect(transport.ready).toHaveBeenCalledTimes(1);
    expect(transport.eventsOfKind("fetch").length).toBeGreaterThan(0);
  });

  it("reports an auth failure to the host", async () => {
    const transport = new FakeTransport();
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: "unauthorized" }, 401)));
    render(<App transport={transport} init={{ viewId: "view-1", filters: {} }} queryClient={createQueryClient()} />);
    await waitFor(() => expect(transport.failed).toHaveBeenCalledWith("authed", expect.stringContaining("401")));
    expect(transport.ready).not.toHaveBeenCalled();
  });

  it("refetches with the new filters when Apply is pressed", async () => {
    const transport = new FakeTransport();
    await renderApp(transport);
    expect(fetchedWith("/api/orders", "region", "emea")).toBe(false);

    fireEvent.change(screen.getByLabelText("Region"), { target: { value: "emea" } });
    expect(fetchedWith("/api/orders", "region", "emea")).toBe(false);
    expect(transport.eventsOfKind("action")).toContainEqual(expect.stringMatching(/filters_draft.*"draft":\{"region":"emea"\}/));
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => expect(fetchedWith("/api/orders", "region", "emea")).toBe(true));
    expect(fetchedWith("/api/stats", "region", "emea")).toBe(true);
    expect(transport.eventsOfKind("action")).toContainEqual(
      expect.stringMatching(/filters_applied.*"filters":\{"region":"emea"\}.*"draft":\{"region":"emea"\}/),
    );
  });

  it("applies set_filters from the host, refetches and answers with the new state", async () => {
    const transport = new FakeTransport();
    await renderApp(transport);
    expect(transport.handler).toBeDefined();

    let result: Awaited<ReturnType<NonNullable<typeof transport.handler>>> | undefined;
    await act(async () => {
      result = await transport.handler?.({ id: "c1", kind: "set_filters", filters: { region: "apac" } });
    });

    expect(result?.ok).toBe(true);
    expect(result?.state).toMatchObject({ filters: { region: "apac" }, matched: 7 });
    expect(fetchedWith("/api/orders", "region", "apac")).toBe(true);
    await waitFor(() => expect((screen.getByLabelText("Region") as HTMLSelectElement).value).toBe("apac"));
  });

  it("apply from the host posts the scenario and reports the state", async () => {
    const transport = new FakeTransport();
    await renderApp(transport);
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "hardware" } });

    let result: Awaited<ReturnType<NonNullable<typeof transport.handler>>> | undefined;
    await act(async () => {
      result = await transport.handler?.({ id: "c2", kind: "apply" });
    });

    expect(result?.ok).toBe(true);
    expect(result?.state).toMatchObject({ filters: { category: "hardware" }, scenario: "applied" });
    expect(calls.some((url) => url.pathname === "/api/actions/apply")).toBe(true);
  });

  it("view_navigate switches the page and view_get_state reports it", async () => {
    const transport = new FakeTransport();
    await renderApp(transport);
    expect(transport.viewHandler).toBeDefined();

    let navigated: Record<string, unknown> | undefined;
    await act(async () => {
      navigated = await transport.viewHandler?.("view_navigate", { tab: "orders" });
    });
    expect(navigated).toEqual({ route: "/orders" });
    await waitFor(() => expect(screen.getByRole("link", { name: "Orders" }).getAttribute("aria-current")).toBe("page"));

    let state: Record<string, unknown> | undefined;
    await act(async () => {
      state = await transport.viewHandler?.("view_get_state", { detail: "summary" });
    });
    expect(state).toMatchObject({ route: "/orders", filters: {}, kpis: { revenue: 250, orders: 3, matched: 42 } });
    expect(JSON.stringify(state).length).toBeLessThanOrEqual(1500);
    expect((state?.rows as unknown[]).length).toBeGreaterThan(0);
  });

  it("view_set_filters applies filters and emits an action event", async () => {
    const transport = new FakeTransport();
    await renderApp(transport);
    let result: Record<string, unknown> | undefined;
    await act(async () => {
      result = await transport.viewHandler?.("view_set_filters", { region: "apac", apply: true });
    });
    expect(result).toMatchObject({ filters: { region: "apac" }, matched: 7, scenario: "applied" });
    await waitFor(() => expect((screen.getByLabelText("Region") as HTMLSelectElement).value).toBe("apac"));
    expect(transport.eventsOfKind("action").some((line) => line.includes("command_apply"))).toBe(true);
  });

  it("view_click_action runs the same calls as the buttons", async () => {
    const transport = new FakeTransport();
    await renderApp(transport);
    let saved: Record<string, unknown> | undefined;
    await act(async () => {
      saved = await transport.viewHandler?.("view_click_action", { action: "save_snapshot", label: "from model" });
    });
    expect(transport.callTool).toHaveBeenCalledWith("save_snapshot", { label: "from model" });
    expect(saved).toMatchObject({ action: "save_snapshot", label: "from model" });
    await act(async () => {
      await transport.viewHandler?.("view_click_action", { action: "server_recalc" });
    });
    expect(transport.callTool).toHaveBeenCalledWith("query_sales_data", { view: "calculated", use_ui_filters: true });
  });

  it("rejects unknown view tools and invalid arguments", async () => {
    const transport = new FakeTransport();
    await renderApp(transport);
    await expect(transport.viewHandler?.("view_bogus", {})).rejects.toThrow(/unknown view tool/);
    await expect(transport.viewHandler?.("view_navigate", { tab: "home" })).rejects.toThrow(/invalid arguments/);
  });

  it("sends the Claude buttons through the transport", async () => {
    const transport = new FakeTransport("iframe");
    await renderApp(transport);

    fireEvent.click(screen.getByRole("button", { name: /Ask Claude about this view/ }));
    expect(transport.prompt).toHaveBeenCalledTimes(1);
    expect(transport.prompt.mock.calls[0]?.[0]).toMatch(/no filters/);

    fireEvent.change(screen.getByLabelText("Snapshot label"), { target: { value: "before review" } });
    fireEvent.click(screen.getByRole("button", { name: /Save snapshot/ }));
    await waitFor(() => expect(transport.callTool).toHaveBeenCalledWith("save_snapshot", { label: "before review" }));

    fireEvent.click(screen.getByRole("button", { name: /Server recalculation/ }));
    await waitFor(() => expect(transport.callTool).toHaveBeenCalledWith("query_sales_data", { view: "calculated", use_ui_filters: true }));
    const shown = await screen.findByText("Server recalculation", { selector: "h3" });
    expect(within(shown.parentElement as HTMLElement).getByText(/"status": "ok"/)).toBeDefined();
  });

  it("disables the Claude buttons in standalone mode", async () => {
    const transport = new FakeTransport("standalone");
    await renderApp(transport);
    for (const name of [/Ask Claude about this view/, /Save snapshot/, /Server recalculation/]) {
      expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it("shows the calculations from fetched stats", async () => {
    await renderApp(new FakeTransport());
    expect(await screen.findByText("+50.0%")).toBeDefined();
    const calc = screen.getByRole("region", { name: "Calculations" });
    expect(within(calc).getByText("emea")).toBeDefined();
    expect(within(calc).getByText("80% of revenue")).toBeDefined();
  });
});
