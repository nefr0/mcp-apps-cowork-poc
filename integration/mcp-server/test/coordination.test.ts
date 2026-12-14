import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCoordinator, VIEW_IDLE_TTL_MS } from "../src/coordination";
import type { UiCoordinator } from "@poc/shared";

const SUB = "user-a";
const OTHER = "user-b";

function readyView(coordinator: UiCoordinator, sub = SUB, viewId = "view-1"): void {
  coordinator.reportReady(sub, { viewId, status: "ready", stage: "data_ready" });
}

describe("createCoordinator", () => {
  let coordinator: UiCoordinator;

  beforeEach(() => {
    vi.useFakeTimers();
    coordinator = createCoordinator();
  });

  afterEach(() => {
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it("open resolves on ready report correlated by open_id", async () => {
    const pending = coordinator.open(SUB, { open_id: "op-1" }, 20_000);
    await vi.advanceTimersByTimeAsync(1_500);
    coordinator.reportReady(SUB, { open_id: "op-1", viewId: "view-1", status: "ready", stage: "data_ready" });
    await expect(pending).resolves.toEqual({ status: "ready", stage: "data_ready", viewId: "view-1", waited_ms: 1_500 });
    expect(coordinator.activeViewId(SUB)).toBe("view-1");
  });

  it("open without open_id resolves the newest pending open", async () => {
    const older = coordinator.open(SUB, {}, 5_000);
    const newer = coordinator.open(SUB, {}, 10_000);
    readyView(coordinator);
    await expect(newer).resolves.toMatchObject({ status: "ready", viewId: "view-1" });
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(older).resolves.toMatchObject({ status: "unconfirmed" });
  });

  it("intermediate stages update stage without resolving", async () => {
    const pending = coordinator.open(SUB, { open_id: "op-1" }, 3_000);
    coordinator.reportReady(SUB, { open_id: "op-1", viewId: "view-1", status: "ready", stage: "site_loaded" });
    expect(coordinator.activeViewId(SUB)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(pending).resolves.toEqual({ status: "unconfirmed", stage: "site_loaded", viewId: "view-1", waited_ms: 3_000 });
  });

  it("open resolves on failed report with reason", async () => {
    const pending = coordinator.open(SUB, { open_id: "op-1" }, 20_000);
    coordinator.reportReady(SUB, { open_id: "op-1", viewId: "view-1", status: "failed", stage: "authed", reason: "login_required" });
    await expect(pending).resolves.toEqual({
      status: "failed",
      stage: "authed",
      reason: "login_required",
      viewId: "view-1",
      waited_ms: 0,
    });
    expect(coordinator.activeViewId(SUB)).toBeUndefined();
  });

  it("open returns unconfirmed with pending stage at timeout", async () => {
    const pending = coordinator.open(SUB, { open_id: "op-1" }, 20_000);
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(pending).resolves.toEqual({ status: "unconfirmed", stage: "pending", viewId: "", waited_ms: 20_000 });
  });

  it("report before open resolves immediately from recorded readiness", async () => {
    coordinator.reportReady(SUB, { open_id: "op-9", viewId: "view-9", status: "ready", stage: "data_ready" });
    await expect(coordinator.open(SUB, { open_id: "op-9" }, 20_000)).resolves.toEqual({
      status: "ready",
      stage: "data_ready",
      viewId: "view-9",
      waited_ms: 0,
    });
  });

  it("status without view is no_view", async () => {
    await expect(coordinator.status(SUB, 0)).resolves.toEqual({ status: "unconfirmed", stage: "no_view", viewId: "", waited_ms: 0 });
    const waiting = coordinator.status(SUB, 2_000);
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(waiting).resolves.toEqual({ status: "unconfirmed", stage: "no_view", viewId: "", waited_ms: 2_000 });
  });

  it("status waits after unconfirmed open and resolves on ready", async () => {
    const pending = coordinator.open(SUB, { open_id: "op-1" }, 1_000);
    coordinator.reportReady(SUB, { open_id: "op-1", viewId: "view-1", status: "ready", stage: "shell_ready" });
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(pending).resolves.toMatchObject({ status: "unconfirmed", stage: "shell_ready" });
    const waiting = coordinator.status(SUB, 10_000);
    await vi.advanceTimersByTimeAsync(4_000);
    coordinator.reportReady(SUB, { open_id: "op-1", viewId: "view-1", status: "ready", stage: "data_ready" });
    await expect(waiting).resolves.toEqual({ status: "ready", stage: "data_ready", viewId: "view-1", waited_ms: 4_000 });
    await expect(coordinator.status(SUB, 5_000)).resolves.toMatchObject({ status: "ready", waited_ms: 0 });
  });

  it("enqueue without active view returns no_active_view", async () => {
    await expect(coordinator.enqueue(SUB, { kind: "apply" }, 5_000)).resolves.toEqual({ status: "no_active_view" });
  });

  it("enqueue, poll and ack return the applied state", async () => {
    readyView(coordinator);
    const result = coordinator.enqueue(SUB, { kind: "set_filters", filters: { region: "emea" } }, 10_000);
    const commands = await coordinator.poll(SUB, "view-1", 25_000);
    expect(commands).toEqual([{ id: expect.any(String), kind: "set_filters", filters: { region: "emea" } }]);
    const [command] = commands;
    coordinator.ack(SUB, { viewId: "view-1", command_id: command?.id ?? "", ok: true, state: { region: "emea" } });
    await expect(result).resolves.toEqual({ status: "applied", state: { region: "emea" } });
  });

  it("ack with ok false settles the command as failed with the view error", async () => {
    readyView(coordinator);
    const result = coordinator.enqueue(SUB, { kind: "apply" }, 10_000);
    const [command] = await coordinator.poll(SUB, "view-1", 0);
    coordinator.ack(SUB, { viewId: "view-1", command_id: command?.id ?? "", ok: false, state: { error: "bad" } });
    await expect(result).resolves.toEqual({ status: "failed", state: { error: "bad" }, message: "bad" });
  });

  it("enqueue times out without ack and drops the queued command", async () => {
    readyView(coordinator);
    const result = coordinator.enqueue(SUB, { kind: "apply" }, 5_000);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(result).resolves.toEqual({ status: "timeout" });
    await expect(coordinator.poll(SUB, "view-1", 0)).resolves.toEqual([]);
  });

  it("poll returns early when a command is enqueued", async () => {
    readyView(coordinator);
    const polled = coordinator.poll(SUB, "view-1", 25_000);
    await vi.advanceTimersByTimeAsync(3_000);
    const result = coordinator.enqueue(SUB, { kind: "apply" }, 10_000);
    const commands = await polled;
    expect(commands).toHaveLength(1);
    coordinator.ack(SUB, { viewId: "view-1", command_id: commands[0]?.id ?? "", ok: true, state: {} });
    await expect(result).resolves.toEqual({ status: "applied", state: {} });
  });

  it("poll returns [] at timeout, capped at 25 s", async () => {
    readyView(coordinator);
    const polled = coordinator.poll(SUB, "view-1", 60_000);
    await vi.advanceTimersByTimeAsync(25_000);
    await expect(polled).resolves.toEqual([]);
  });

  it("a new poll resolves the previous one with []", async () => {
    readyView(coordinator);
    const first = coordinator.poll(SUB, "view-1", 25_000);
    const second = coordinator.poll(SUB, "view-1", 25_000);
    await expect(first).resolves.toEqual([]);
    await vi.advanceTimersByTimeAsync(25_000);
    await expect(second).resolves.toEqual([]);
  });

  it("isolates subs: other sub cannot poll or ack", async () => {
    readyView(coordinator);
    expect(coordinator.activeViewId(OTHER)).toBeUndefined();
    await expect(coordinator.enqueue(OTHER, { kind: "apply" }, 1_000)).resolves.toEqual({ status: "no_active_view" });
    const result = coordinator.enqueue(SUB, { kind: "apply" }, 5_000);
    await expect(coordinator.poll(OTHER, "view-1", 0)).resolves.toEqual([]);
    const [command] = await coordinator.poll(SUB, "view-1", 0);
    coordinator.ack(OTHER, { viewId: "view-1", command_id: command?.id ?? "", ok: true, state: { hijack: true } });
    coordinator.ack(SUB, { viewId: "view-1", command_id: "unknown", ok: true, state: {} });
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(result).resolves.toEqual({ status: "timeout" });
    const otherOpen = coordinator.open(OTHER, {}, 1_000);
    readyView(coordinator, SUB, "view-2");
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(otherOpen).resolves.toMatchObject({ status: "unconfirmed", stage: "pending" });
  });

  it("expires idle views after 30 minutes", async () => {
    readyView(coordinator);
    vi.advanceTimersByTime(VIEW_IDLE_TTL_MS + 1);
    expect(coordinator.activeViewId(SUB)).toBeUndefined();
    await expect(coordinator.status(SUB, 0)).resolves.toMatchObject({ stage: "no_view" });
  });
});
