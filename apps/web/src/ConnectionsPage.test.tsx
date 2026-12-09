import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MailboxConnectionView } from "@mycrm/shared";
import type { ConnectionImpact, ConnectionsApi, ConnectionsResult, DisconnectResult } from "./api";
import { ConnectionsPage } from "./ConnectionsPage";

const connection: MailboxConnectionView = {
  provider: "google",
  accountEmail: "owner@example.com",
  scopes: ["gmail.readonly", "calendar.readonly"],
  status: "active",
  connectedAt: "2026-11-03T09:30:00.000Z",
};
const impact: ConnectionImpact = {
  accountEmail: "owner@example.com",
  calendarEvents: 12,
  heldMail: 3,
  syncCursors: 1,
  shared: false,
};
const done: DisconnectResult = { revoked: true, purged: { calendarEvents: 12, heldMail: 3, syncCursors: 1 } };
const ok = <T,>(value: T): ConnectionsResult<T> => ({ kind: "ok", value });
const unavailable = { kind: "error" as const, message: "mycrm is unavailable right now. Please try again shortly." };

function fake(over: Partial<ConnectionsApi> = {}): ConnectionsApi {
  return {
    list: vi.fn(async () => ok([connection])),
    impact: vi.fn(async () => ok(impact)),
    disconnect: vi.fn(async () => ok(done)),
    ...over,
  };
}

function open(api: ConnectionsApi, search = "") {
  window.history.replaceState(null, "", `/settings/connections${search}`);
  const navigate = vi.fn();
  render(<ConnectionsPage connections={api} navigate={navigate} />);
  return navigate;
}

afterEach(cleanup);

describe("ConnectionsPage", () => {
  it("ONB-50 lists connections and shows an empty state", async () => {
    open(fake());
    expect(await screen.findByText("owner@example.com")).toBeTruthy();
    expect(screen.getByText(/active/i)).toBeTruthy();
    expect(screen.getByText(/2026/)).toBeTruthy(); // connected time is rendered
    expect(screen.queryByText(/token|ciphertext/i)).toBeNull();
    cleanup();

    open(fake({ list: vi.fn(async () => ok([])) }));
    expect(await screen.findByRole("button", { name: "Connect Google" })).toBeTruthy();
    expect(screen.queryByText("owner@example.com")).toBeNull();
    expect(screen.getByText(/no .*connect/i)).toBeTruthy();
  });

  it("ONB-50 a failed list shows an error and retry", async () => {
    const list = vi.fn<ConnectionsApi["list"]>().mockResolvedValueOnce(unavailable).mockResolvedValueOnce(ok([connection]));
    open(fake({ list }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText("owner@example.com")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("owner@example.com")).toBeTruthy();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("ONB-51 connect navigates to the start route", async () => {
    const navigate = open(fake({ list: vi.fn(async () => ok([])) }));
    fireEvent.click(await screen.findByRole("button", { name: "Connect Google" }));
    expect(navigate).toHaveBeenCalledWith("/api/connections/google/start");
  });

  it("ONB-51 the return result is a banner", async () => {
    const empty = () => fake({ list: vi.fn(async () => ok([])) });

    open(empty(), "?connected=google");
    expect((await screen.findByRole("status")).textContent).toMatch(/connected/i);
    cleanup();

    open(empty(), "?error=missing_scope");
    expect((await screen.findByRole("alert")).textContent).toMatch(/both/i);
    expect(screen.getByRole("alert").textContent).toMatch(/read-only/i);
    cleanup();

    open(empty(), "?error=cancelled");
    const cancelled = (await screen.findByRole("alert")).textContent ?? "";
    expect(cancelled).toMatch(/cancel/i);
    expect(cancelled).toMatch(/nothing was connected/i);
    cleanup();

    const raw = "<b>boom</b>";
    open(empty(), `?error=${encodeURIComponent(raw)}`);
    const generic = (await screen.findByRole("alert")).textContent ?? "";
    expect(generic.length).toBeGreaterThan(0);
    expect(generic).not.toContain("boom");
    expect(document.body.innerHTML).not.toContain("<b>boom");
  });

  it("ONB-52 the dialog names the counts and sends nothing until confirmed", async () => {
    const api = fake();
    open(api);
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));

    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(within(dialog).getByText(/12/)).toBeTruthy());
    const text = dialog.textContent ?? "";
    expect(text).toContain("owner@example.com");
    expect(text).toMatch(/12\s+calendar events/i);
    expect(text).toMatch(/3\s+held mail/i);
    expect(text).toMatch(/1\s+sync cursor/i);
    expect(api.impact).toHaveBeenCalledTimes(1);

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.disconnect).not.toHaveBeenCalled();
  });

  it("ONB-52 a shared mailbox says nothing is deleted", async () => {
    const shared: ConnectionImpact = { ...impact, calendarEvents: 0, heldMail: 0, syncCursors: 0, shared: true };
    open(fake({ impact: vi.fn(async () => ok(shared)) }));
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog.textContent).toMatch(/another member/i));
    expect(dialog.textContent).toMatch(/no synced data/i);
    expect(within(dialog).getByRole("button", { name: "Confirm" })).toBeTruthy();
  });

  it("ONB-52 an impact failure offers no confirm", async () => {
    const api = fake({ impact: vi.fn(async () => unavailable) });
    open(api);
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("alert")).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Confirm" })).toBeNull();
    expect(api.disconnect).not.toHaveBeenCalled();
  });

  it("ONB-53 success removes the row and shows the result", async () => {
    let resolve: (r: ConnectionsResult<DisconnectResult>) => void = () => {};
    const disconnect = vi.fn(
      () =>
        new Promise<ConnectionsResult<DisconnectResult>>((r) => {
          resolve = r;
        }),
    );
    const list = vi
      .fn<ConnectionsApi["list"]>()
      .mockResolvedValueOnce(ok([connection]))
      .mockResolvedValue(ok([]));
    open(fake({ disconnect, list }));
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    const dialog = await screen.findByRole("dialog");
    const confirm = await within(dialog).findByRole("button", { name: "Confirm" });

    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(disconnect).toHaveBeenCalledTimes(1);

    resolve(ok({ revoked: false, purged: { calendarEvents: 12, heldMail: 3, syncCursors: 1 } }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText("owner@example.com")).toBeNull();
    const line = (await screen.findByRole("status")).textContent ?? "";
    expect(line).toMatch(/12/);
    expect(line).toMatch(/could not be revoked/i);
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it("ONB-53 a 503 keeps the connection and allows a retry", async () => {
    const disconnect = vi
      .fn<ConnectionsApi["disconnect"]>()
      .mockResolvedValueOnce(unavailable)
      .mockResolvedValueOnce(ok(done));
    open(fake({ disconnect, list: vi.fn().mockResolvedValueOnce(ok([connection])).mockResolvedValue(ok([])) }));
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(await within(dialog).findByRole("button", { name: "Confirm" }));

    expect(await within(dialog).findByRole("alert")).toBeTruthy();
    expect(dialog.textContent).toMatch(/unavailable/i);
    expect(screen.getByText("owner@example.com")).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(disconnect).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("owner@example.com")).toBeNull();
  });
});
