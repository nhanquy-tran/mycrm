import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BackfillProgress, MailboxConnectionView } from "@mycrm/shared";
import type { BackfillApi, BackfillResult, ConnectionsApi } from "./api";
import { ConnectionsPage } from "./ConnectionsPage";

const connection: MailboxConnectionView = {
  provider: "google",
  accountEmail: "owner@example.com",
  scopes: ["gmail.readonly", "calendar.readonly"],
  status: "active",
  connectedAt: "2026-11-03T09:30:00.000Z",
};
const view = (over: Partial<BackfillProgress>): BackfillProgress => ({
  status: "running",
  processed: 250,
  estimate: 1000,
  percent: 25,
  secondsRemaining: 300,
  stalled: false,
  startedAt: "2026-12-01T12:00:00.000Z",
  ...over,
});
const ok = (value: BackfillProgress): BackfillResult => ({ kind: "ok", value });

const connections: ConnectionsApi = {
  list: vi.fn(async () => ({ kind: "ok" as const, value: [connection] })),
  impact: vi.fn(),
  disconnect: vi.fn(),
};

const flush = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

async function open(client: BackfillApi) {
  window.history.replaceState(null, "", "/settings/connections");
  render(<ConnectionsPage connections={connections} navigate={vi.fn()} backfill={client} />);
  await flush();
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("BackfillPanel", () => {
  it("ONB-29 the connections page shows the progress panel and its failure states", async () => {
    // U: running at 25%, the next poll is done
    const uGet = vi.fn(async () => ok(view({ status: "done", processed: 1000, percent: 100, secondsRemaining: null })));
    const u: BackfillApi = { start: vi.fn(async () => ok(view({}))), get: uGet };
    await open(u);

    expect(u.start).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("progressbar")).toBeTruthy();
    expect(screen.getByText(/25%/)).toBeTruthy();
    expect(screen.getByText("About 5 minutes left (estimate)")).toBeTruthy();
    expect(screen.getByText(/approximate/i)).toBeTruthy();

    await tick(5000);
    expect(uGet).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Done: 1000 messages read")).toBeTruthy();
    await tick(30_000);
    expect(uGet).toHaveBeenCalledTimes(1);
    expect(u.start).toHaveBeenCalledTimes(1);
    cleanup();

    // V: not connected, so nothing is shown and nothing is polled
    const vGet = vi.fn();
    const v: BackfillApi = { start: vi.fn(async (): Promise<BackfillResult> => ({ kind: "not_connected" })), get: vGet };
    await open(v);
    await tick(15_000);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.queryByText(/messages read|minutes left|Estimating/)).toBeNull();
    expect(vGet).not.toHaveBeenCalled();
    cleanup();

    // W: unavailable shows an alert and Retry starts again
    const w: BackfillApi = { start: vi.fn(async (): Promise<BackfillResult> => ({ kind: "unavailable" })), get: vi.fn() };
    await open(w);
    expect(screen.getByRole("alert").textContent).toMatch(/load the mail import right now/);
    expect(screen.queryByRole("progressbar")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await flush();
    expect(w.start).toHaveBeenCalledTimes(2);
    expect(w.get).not.toHaveBeenCalled();
    cleanup();

    // unknown time left shows "Estimating", and a stalled poll shows the paused note
    const client: BackfillApi = {
      start: vi.fn(async () => ok(view({ processed: 0, percent: 0, secondsRemaining: null }))),
      get: vi.fn(async () => ok(view({ stalled: true }))),
    };
    await open(client);
    expect(screen.getByText(/Estimating/)).toBeTruthy();

    await tick(5000);
    expect(screen.getByText(/Paused, retrying; reconnect Google if this stays/)).toBeTruthy();
  });
});
