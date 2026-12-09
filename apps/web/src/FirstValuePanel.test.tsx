import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FirstValueView, MailboxConnectionView } from "@mycrm/shared";
import type { BackfillApi, ConnectionsApi, FirstValueApi, FirstValueResult } from "./api";
import { ConnectionsPage } from "./ConnectionsPage";
import { FirstValuePanel } from "./FirstValuePanel";

const view = (over: Partial<FirstValueView> = {}): FirstValueView => ({
  ready: true,
  elapsedSeconds: 240,
  withinTarget: true,
  backfillStatus: "done",
  deals: [
    { id: "d1", name: "Renewal", stageName: "Proposal", companyName: "Acme", amount: "1500.50", updatedAt: "2026-12-08T10:00:00.000Z" },
    { id: "d2", name: "Pilot", stageName: null, companyName: null, amount: null, updatedAt: "2026-12-07T10:00:00.000Z" },
  ],
  contacts: [{ id: "c1", fullName: "Bao Tran", email: "bao@example.com", companyName: "Acme", dealCount: 2 }],
  ...over,
});
const notReady = (over: Partial<FirstValueView> = {}) =>
  view({ ready: false, withinTarget: false, elapsedSeconds: 30, backfillStatus: "running", deals: [], contacts: [], ...over });
const ok = (value: FirstValueView): FirstValueResult => ({ kind: "ok", value });

const flush = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("FirstValuePanel", () => {
  it("ONB-36 ready, not ready and not connected", async () => {
    const a: FirstValueApi = { get: vi.fn(async () => ok(view())) };
    render(<FirstValuePanel client={a} />);
    await flush();
    expect(screen.getByText("Active deals")).toBeTruthy();
    expect(screen.getByText("Key contacts")).toBeTruthy();
    expect(screen.getByText(/Renewal/)).toBeTruthy();
    expect(screen.getByText(/Pilot/)).toBeTruthy();
    expect(screen.getByText(/Bao Tran/)).toBeTruthy();
    // 240 s / 60 = 4 minutes
    expect(screen.getByText("Ready, 4 minutes since you connected")).toBeTruthy();
    expect(screen.queryByText("Nothing yet; we are still reading your mail")).toBeNull();
    cleanup();

    const b: FirstValueApi = { get: vi.fn(async () => ok(notReady())) };
    render(<FirstValuePanel client={b} />);
    await flush();
    expect(screen.getByText("Nothing yet; we are still reading your mail")).toBeTruthy();
    expect(screen.queryByText(/Ready, /)).toBeNull();
    cleanup();

    const c: FirstValueApi = { get: vi.fn(async (): Promise<FirstValueResult> => ({ kind: "not_connected" })) };
    const { container } = render(<FirstValuePanel client={c} />);
    await flush();
    expect(container.textContent).toBe("");
    await tick(15_000);
    expect(c.get).toHaveBeenCalledTimes(1);
  });

  it("ONB-37 polling stops when ready and done", async () => {
    const start = Date.now();
    const times: number[] = [];
    const steps = [notReady({ backfillStatus: "running" }), view({ backfillStatus: "running" }), view({ backfillStatus: "done" })];
    const a: FirstValueApi = {
      get: vi.fn(async () => {
        times.push(Date.now() - start);
        return ok(steps[Math.min(times.length - 1, steps.length - 1)] as FirstValueView);
      }),
    };
    const backfill: BackfillApi = { start: vi.fn(), get: vi.fn() };
    const first = render(<FirstValuePanel client={a} />);
    await flush();
    await tick(20_000);
    expect(times).toEqual([0, 5000, 10_000]);
    first.unmount();
    await tick(20_000);
    expect(a.get).toHaveBeenCalledTimes(3);

    const bTimes: number[] = [];
    const b: FirstValueApi = {
      get: vi.fn(async () => {
        bTimes.push(Date.now() - start);
        return ok(view({ backfillStatus: null }));
      }),
    };
    const second = render(<FirstValuePanel client={b} />);
    await flush();
    await tick(20_000);
    second.unmount();
    await tick(20_000);
    expect(b.get).toHaveBeenCalledTimes(1);
    expect(backfill.start).not.toHaveBeenCalled();
    expect(backfill.get).not.toHaveBeenCalled();
  });

  it("ONB-38 failure after a successful load", async () => {
    const get = vi
      .fn<FirstValueApi["get"]>()
      .mockResolvedValueOnce(ok(view({ backfillStatus: "running" })))
      .mockResolvedValueOnce({ kind: "unavailable" })
      .mockResolvedValue(ok(view({ backfillStatus: "done" })));
    render(<FirstValuePanel client={{ get }} />);
    await flush();
    expect(screen.getByText(/Renewal/)).toBeTruthy();

    await tick(5000);
    expect(get).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("alert").textContent).toBe("We can't load your first records right now");
    expect(screen.getByText(/Renewal/)).toBeTruthy();
    expect(screen.getByText(/Bao Tran/)).toBeTruthy();

    await tick(30_000);
    expect(get).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await flush();
    expect(get).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ONB-39 the route answers through createApp and the page renders the panel", async () => {
    const connection: MailboxConnectionView = {
      provider: "google",
      accountEmail: "owner@example.com",
      scopes: ["gmail.readonly", "calendar.readonly"],
      status: "active",
      connectedAt: "2026-11-03T09:30:00.000Z",
    };
    const connections: ConnectionsApi = {
      list: vi.fn(async () => ({ kind: "ok" as const, value: [connection] })),
      impact: vi.fn(),
      disconnect: vi.fn(),
    };
    const backfill: BackfillApi = {
      start: vi.fn(async () => ({
        kind: "ok" as const,
        value: { status: "done" as const, processed: 10, estimate: 10, percent: 100, secondsRemaining: null, stalled: false, startedAt: "2026-12-09T11:00:00.000Z" },
      })),
      get: vi.fn(),
    };
    const firstValue: FirstValueApi = { get: vi.fn(async () => ok(view())) };
    window.history.replaceState(null, "", "/settings/connections");
    const { container } = render(<ConnectionsPage connections={connections} navigate={vi.fn()} backfill={backfill} firstValue={firstValue} />);
    await flush();

    expect(firstValue.get).toHaveBeenCalledTimes(1);
    const text = container.textContent ?? "";
    expect(text).toContain("Mail import");
    expect(text).toContain("Active deals");
    expect(text.indexOf("Active deals")).toBeGreaterThan(text.indexOf("Mail import"));
  });
});
