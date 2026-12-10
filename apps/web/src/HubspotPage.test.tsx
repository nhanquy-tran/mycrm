import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeResponse, WorkspaceRole } from "@mycrm/shared";
import type { ApiClient, ProposalsApi } from "./api";
import { HubspotPage } from "./HubspotPage";
import type { HubspotApi, HubspotConnected, HubspotConnection, HubspotResult, HubspotSyncEntry } from "./hubspotApi";
import { Root } from "./Root";
import { WorkspaceHeader } from "./WorkspaceHeader";

beforeEach(() => {
  vi.stubGlobal("fetch", async () => ({ ok: true }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ok = <T,>(value: T): HubspotResult<T> => ({ kind: "ok", value });
const err = <T,>(code: string): HubspotResult<T> => ({
  kind: "error",
  code,
  message: code === "unauthenticated" ? `failed ${code}. Your session has ended, sign in again.` : `failed ${code}`,
});

const CONNECTED_AT = "2026-12-05T10:00:00.000Z";
const conn = (over: Partial<HubspotConnected> = {}): HubspotConnected => ({
  connected: true,
  hubId: "123",
  scopes: ["crm.objects.contacts.read", "crm.objects.deals.read"],
  status: "active",
  connectedAt: CONNECTED_AT,
  ...over,
});
const entry = (objectType: HubspotSyncEntry["objectType"], over: Partial<HubspotSyncEntry> = {}): HubspotSyncEntry => ({
  objectType,
  linked: 0,
  skipped: 0,
  lastSyncedAt: null,
  lastError: null,
  updatedAt: null,
  ...over,
});
const syncOf = (over: Partial<Record<HubspotSyncEntry["objectType"], Partial<HubspotSyncEntry>>> = {}): HubspotSyncEntry[] => [
  entry("contacts", over.contacts),
  entry("companies", over.companies),
  entry("deals", over.deals),
];

type Fake = { [K in keyof HubspotApi]: ReturnType<typeof vi.fn<HubspotApi[K]>> };
function fakeHubspot(over: Partial<HubspotApi> = {}): Fake {
  return {
    status: vi.fn<HubspotApi["status"]>(async () => ok<HubspotConnection>(conn())),
    syncStatus: vi.fn<HubspotApi["syncStatus"]>(async () => ok(syncOf())),
    connect: vi.fn<HubspotApi["connect"]>(async () => ok(conn())),
    disconnect: vi.fn<HubspotApi["disconnect"]>(async () => ok({ disconnected: true as const, revokedAtProvider: false })),
    ...over,
  } as Fake;
}
const notConnected = (): HubspotResult<HubspotConnection> => ok({ connected: false });

const text = (c: HTMLElement) => (c.textContent ?? "").replace(/\s+/g, " ");
const body = () => text(document.body);
const field = () => screen.getByLabelText("HubSpot token") as HTMLInputElement;
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const alertText = () => text(screen.getByRole("alert"));
const noCalls = (api: Fake) => {
  for (const fn of Object.values(api)) expect(fn).not.toHaveBeenCalled();
};

const me = (role: WorkspaceRole): MeResponse => ({ user: { id: "u1", email: "ana@acme.test", displayName: null }, workspace: { id: "w1", name: "Acme" }, role });
const fakeApi = (role: WorkspaceRole): ApiClient => ({
  me: vi.fn(async () => ({ kind: "ok" as const, me: me(role) })),
  signOut: vi.fn(async () => true),
  auditEvents: vi.fn(async () => ({ kind: "error" as const })),
});
const proposals = { list: async () => ({ kind: "error" }) } as unknown as ProposalsApi;

describe("HubspotPage", () => {
  it("IMP-82 link and page by role", async () => {
    for (const role of ["viewer", "member", "admin"] as const) {
      const header = render(<WorkspaceHeader me={me(role)} onSignOut={async () => undefined} />);
      const link = screen.queryByRole("link", { name: "HubSpot" });
      if (role === "admin") expect(link?.getAttribute("href")).toBe("/settings/hubspot");
      else expect(link).toBeNull();
      header.unmount();
    }

    for (const role of ["viewer", "member", "admin"] as const) {
      window.history.replaceState(null, "", "/settings/hubspot");
      const hubspotApi = fakeHubspot({ status: vi.fn<HubspotApi["status"]>(async () => notConnected()) });
      const view = render(<Root api={fakeApi(role)} hubspotApi={hubspotApi} proposals={proposals} navigate={vi.fn()} />);
      if (role === "admin") {
        await screen.findByLabelText("HubSpot token");
        expect(screen.queryByText("HubSpot settings are for admins")).toBeNull();
        expect(screen.getByRole("link", { name: "HubSpot" }).getAttribute("href")).toBe("/settings/hubspot");
      } else {
        await screen.findByText("HubSpot settings are for admins");
        expect(screen.queryByLabelText("HubSpot token")).toBeNull();
        expect(screen.queryByRole("link", { name: "HubSpot" })).toBeNull();
        noCalls(hubspotApi);
      }
      view.unmount();
    }
  });

  it("IMP-83 connect with a read-only token", async () => {
    const api = fakeHubspot({
      status: vi.fn<HubspotApi["status"]>(async () => notConnected()),
      connect: vi.fn<HubspotApi["connect"]>(async () => ok(conn({ hubId: "123", scopes: ["crm.objects.contacts.read"] }))),
    });
    render(<HubspotPage role="admin" hubspotApi={api} />);
    await screen.findByLabelText("HubSpot token");
    expect(field().type).toBe("password");

    type(" pat-na1-abc ");
    fireEvent.click(screen.getByRole("button", { name: "Connect HubSpot" }));
    await screen.findByText(/123/);

    expect(api.connect).toHaveBeenCalledTimes(1);
    expect(api.connect).toHaveBeenCalledWith("pat-na1-abc");
    expect(body()).toContain("crm.objects.contacts.read");
    expect(body()).not.toContain("pat-na1-abc");
    expect((screen.queryByLabelText("HubSpot token") as HTMLInputElement | null)?.value ?? "").toBe("");
  });

  it("IMP-84 write scope, rejected token and 503", async () => {
    const codes = ["hubspot_write_scope", "hubspot_invalid_token", "hubspot_unavailable", "network"];
    const answers = [...codes];
    const api = fakeHubspot({
      status: vi.fn<HubspotApi["status"]>(async () => notConnected()),
      connect: vi.fn<HubspotApi["connect"]>(async () => err(answers.shift() ?? "unknown")),
    });
    render(<HubspotPage role="admin" hubspotApi={api} />);
    await screen.findByLabelText("HubSpot token");

    const seen: string[] = [];
    for (const code of codes) {
      type("pat-na1-secret");
      fireEvent.click(screen.getByRole("button", { name: "Connect HubSpot" }));
      await waitFor(() => expect(alertText()).toContain(`failed ${code}`));
      seen.push(alertText());
      expect(field().value).toBe("");
      expect(body()).not.toContain("pat-na1-secret");
      expect(screen.getByRole("button", { name: "Connect HubSpot" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
    }
    expect(new Set(seen).size).toBe(codes.length);
    expect(api.connect).toHaveBeenCalledTimes(4);
  });

  it("IMP-85 status view", async () => {
    const api = fakeHubspot({
      syncStatus: vi.fn<HubspotApi["syncStatus"]>(async () =>
        ok(syncOf({ contacts: { linked: 12, skipped: 1, lastSyncedAt: "2026-12-06T09:30:00.000Z" }, deals: { linked: 4 } })),
      ),
    });
    render(<HubspotPage role="admin" hubspotApi={api} />);
    await screen.findByText(/Contacts: 12 pulled, 1 skipped/);

    const page = body();
    expect(page).toContain("123");
    expect(page).toContain("crm.objects.contacts.read");
    expect(page).toContain("crm.objects.deals.read");
    expect(page).toMatch(/2026/);
    expect(page).toContain("Companies: 0 pulled, never synced");
    expect(page).toContain("Deals: 4 pulled");
    expect(page).not.toContain("Paused");
    expect(screen.queryByRole("button", { name: "Reconnect HubSpot" })).toBeNull();
  });

  it("IMP-86 error status, owner_missing, a reconnect that clears it, a retryable error and an unknown code", async () => {
    // 1: connection status error, then a reconnect that makes it active and clears the pause
    const first = fakeHubspot({
      status: vi
        .fn<HubspotApi["status"]>()
        .mockResolvedValueOnce(ok<HubspotConnection>(conn({ status: "error" })))
        .mockResolvedValue(ok<HubspotConnection>(conn({ connectedAt: "2026-12-07T10:00:00.000Z" }))),
    });
    const v1 = render(<HubspotPage role="admin" hubspotApi={first} />);
    await screen.findByText(/Paused/);
    expect(body()).toMatch(/reconnect/i);
    expect(screen.getByRole("button", { name: "Reconnect HubSpot" })).toBeTruthy();
    type(" pat-new ");
    fireEvent.click(screen.getByRole("button", { name: "Reconnect HubSpot" }));
    await waitFor(() => expect(first.connect).toHaveBeenCalledWith("pat-new"));
    await waitFor(() => expect(first.status).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText(/Paused/)).toBeNull());
    expect(first.syncStatus).toHaveBeenCalledTimes(2);
    expect(body()).not.toContain("pat-new");
    v1.unmount();

    // 2: owner_missing recorded after connectedAt pauses and offers the reconnect form
    const second = fakeHubspot({
      syncStatus: vi.fn<HubspotApi["syncStatus"]>(async () =>
        ok(syncOf({ contacts: { lastError: "owner_missing", updatedAt: "2026-12-05T11:00:00.000Z" } })),
      ),
    });
    const v2 = render(<HubspotPage role="admin" hubspotApi={second} />);
    await screen.findByText(/Paused/);
    expect(body()).toContain("owner_missing");
    expect(body()).toMatch(/admin must reconnect|admin to reconnect|reconnect/i);
    type("pat-two");
    fireEvent.click(screen.getByRole("button", { name: "Reconnect HubSpot" }));
    await waitFor(() => expect(second.connect).toHaveBeenCalledWith("pat-two"));
    await waitFor(() => expect(second.syncStatus).toHaveBeenCalledTimes(2));
    v2.unmount();

    // 3: owner_missing recorded before connectedAt is stale: no pause, no reconnect form
    const third = fakeHubspot({
      syncStatus: vi.fn<HubspotApi["syncStatus"]>(async () =>
        ok(syncOf({ contacts: { lastError: "owner_missing", updatedAt: "2026-12-04T11:00:00.000Z" } })),
      ),
    });
    const v3 = render(<HubspotPage role="admin" hubspotApi={third} />);
    await screen.findByText(/Contacts: 0 pulled/);
    expect(body()).not.toContain("Paused");
    expect(screen.queryByRole("button", { name: "Reconnect HubSpot" })).toBeNull();
    v3.unmount();

    // 4: a retryable error is not a pause
    const fourth = fakeHubspot({
      syncStatus: vi.fn<HubspotApi["syncStatus"]>(async () =>
        ok(syncOf({ contacts: { lastError: "hubspot_unavailable", updatedAt: "2026-12-06T11:00:00.000Z" } })),
      ),
    });
    const v4 = render(<HubspotPage role="admin" hubspotApi={fourth} />);
    await screen.findByText(/last attempt failed, will retry/);
    expect(body()).not.toContain("Paused");
    expect(screen.queryByRole("button", { name: "Reconnect HubSpot" })).toBeNull();
    v4.unmount();

    // 5: an unknown code gets a generic text and none of the server's text
    const fifth = fakeHubspot({
      syncStatus: vi.fn<HubspotApi["syncStatus"]>(async () =>
        ok(syncOf({ contacts: { lastError: "weird_code", updatedAt: "2026-12-06T11:00:00.000Z" } })),
      ),
    });
    render(<HubspotPage role="admin" hubspotApi={fifth} />);
    await screen.findByText(/Contacts: 0 pulled/);
    expect(body()).not.toContain("weird_code");
    expect(body()).not.toContain("Paused");
  });

  it("IMP-87 cancel, confirm, double click and failure", async () => {
    let connected = true;
    const api = fakeHubspot({
      status: vi.fn<HubspotApi["status"]>(async () => (connected ? ok<HubspotConnection>(conn()) : notConnected())),
      disconnect: vi.fn<HubspotApi["disconnect"]>(async () => {
        connected = false;
        return ok({ disconnected: true as const, revokedAtProvider: false });
      }),
    });
    const view = render(<HubspotPage role="admin" hubspotApi={api} />);
    await screen.findByText(/Contacts: 0 pulled/);

    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    const dialog = screen.getByRole("dialog");
    const said = text(dialog);
    expect(said).toMatch(/sync/i);
    expect(said).toMatch(/deleted from mycrm/i);
    expect(said).toMatch(/already imported|imported records/i);
    expect(said).toMatch(/active in HubSpot/i);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.disconnect).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    const confirm = within(screen.getByRole("dialog")).getByRole("button", { name: "Disconnect HubSpot" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await screen.findByLabelText("HubSpot token");
    expect(api.disconnect).toHaveBeenCalledTimes(1);
    expect(body()).toMatch(/deactivate/i);
    expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
    view.unmount();

    const failing = fakeHubspot({ disconnect: vi.fn<HubspotApi["disconnect"]>(async () => err("unavailable")) });
    render(<HubspotPage role="admin" hubspotApi={failing} />);
    await screen.findByText(/Contacts: 0 pulled/);
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Disconnect HubSpot" }));
    await waitFor(() => expect(text(screen.getByRole("alert"))).toContain("failed unavailable"));
    expect(failing.disconnect).toHaveBeenCalledTimes(1);
    expect(body()).toContain("123");
    expect(screen.queryByLabelText("HubSpot token")).toBeNull();
  });

  it("IMP-88 connection 503, sync status 503 and a 401", async () => {
    const down = fakeHubspot({ status: vi.fn<HubspotApi["status"]>(async () => err("unavailable")) });
    const v1 = render(<HubspotPage role="admin" hubspotApi={down} />);
    await waitFor(() => expect(alertText()).toContain("failed unavailable"));
    expect(screen.queryByLabelText("HubSpot token")).toBeNull();
    expect(screen.queryByRole("button", { name: "Connect HubSpot" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
    expect(body()).not.toContain("123");
    v1.unmount();

    const half = fakeHubspot({ syncStatus: vi.fn<HubspotApi["syncStatus"]>(async () => err("unavailable")) });
    const v2 = render(<HubspotPage role="admin" hubspotApi={half} />);
    await screen.findByText("Sync status is unavailable");
    expect(body()).toContain("123");
    expect(body()).toContain("crm.objects.contacts.read");
    expect(body()).not.toMatch(/pulled/);
    v2.unmount();

    const signedOut = fakeHubspot({ status: vi.fn<HubspotApi["status"]>(async () => err("unauthenticated")) });
    render(<HubspotPage role="admin" hubspotApi={signedOut} />);
    await waitFor(() => expect(alertText()).toContain("failed unauthenticated"));
    expect(body()).toMatch(/sign in/i);
    expect(screen.queryByLabelText("HubSpot token")).toBeNull();
  });
});
