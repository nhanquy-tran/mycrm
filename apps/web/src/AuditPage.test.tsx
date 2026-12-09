import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import type { AuditEventView, MeResponse, WorkspaceRole } from "@mycrm/shared";
import type { ApiClient, AuditResult } from "./api";
import { Root } from "./Root";

const meAs = (role: WorkspaceRole): MeResponse => ({
  user: { id: "u1", email: "ana@acme.test", displayName: null },
  workspace: { id: "w1", name: "Acme" },
  role,
});

function event(n: number, over: Partial<AuditEventView> = {}): AuditEventView {
  return {
    id: `e${n}`,
    occurredAt: "2026-12-08T10:00:00.000Z",
    actorKind: "person",
    actorId: "u1",
    actorName: "Sam Lee",
    operation: "update",
    table: "workspaces",
    rowId: `row-${n}`,
    changedColumns: ["name"],
    ...over,
  };
}

const events = (from: number, count: number) => Array.from({ length: count }, (_, i) => event(from + i));
const ok = (list: AuditEventView[], nextCursor: string | null = null): AuditResult => ({
  kind: "ok",
  events: list,
  nextCursor,
});

function setup(role: WorkspaceRole, auditEvents: ApiClient["auditEvents"], path = "/audit") {
  window.history.replaceState(null, "", path);
  const api: ApiClient = {
    me: vi.fn(async () => ({ kind: "ok" as const, me: meAs(role) })),
    signOut: vi.fn(async () => true),
    auditEvents,
  };
  render(<Root api={api} navigate={vi.fn()} />);
  return api;
}

const dataRows = () => screen.getAllByRole("row").length - 1;

function at<T>(list: readonly T[], index: number): T {
  const item = list.at(index);
  if (item === undefined) throw new Error(`no item at ${index}`);
  return item;
}
const queryOfCall = (mock: Mock<ApiClient["auditEvents"]>, index: number) => at(mock.mock.calls, index)[0];

afterEach(cleanup);

describe("AuditPage", () => {
  it("WSP-90 events are listed with their actor", async () => {
    const list = [
      event(1, { changedColumns: ["name", "slug"] }),
      event(2, { actorKind: "agent", actorId: "a1", actorName: null, operation: "insert", changedColumns: ["email"] }),
      event(3, { actorKind: "system", actorId: null, actorName: null, operation: "delete", changedColumns: [] }),
    ];
    setup("admin", vi.fn(async () => ok(list)));

    await screen.findByText("Sam Lee");
    expect(dataRows()).toBe(3);
    const rows = screen.getAllByRole("row").slice(1);
    expect(within(at(rows, 0)).getByText("Sam Lee")).toBeTruthy();
    expect(within(at(rows, 0)).getByText("name, slug")).toBeTruthy();
    expect(within(at(rows, 0)).getByText("row-1")).toBeTruthy();
    expect(within(at(rows, 1)).getByText("Agent")).toBeTruthy();
    expect(within(at(rows, 2)).getByText("System")).toBeTruthy();
  });

  it("WSP-90 a person who left shows as a former member", async () => {
    setup("admin", vi.fn(async () => ok([event(1, { actorName: null })])));
    expect(await screen.findByText("Former member")).toBeTruthy();
  });

  it("WSP-91 choosing a filter refetches and updates the URL", async () => {
    const auditEvents = vi.fn<ApiClient["auditEvents"]>(async (q) =>
      q.actorKind === "system" && q.table === "invitations" ? ok([event(9, { table: "invitations" })]) : ok(events(1, 3)),
    );
    setup("admin", auditEvents);
    await waitFor(() => expect(dataRows()).toBe(3));

    fireEvent.change(screen.getByLabelText("Actor kind"), { target: { value: "system" } });
    fireEvent.change(await screen.findByLabelText("Table"), { target: { value: "invitations" } });

    await waitFor(() => expect(dataRows()).toBe(1));
    const last = queryOfCall(auditEvents, -1);
    expect(last).toEqual(expect.objectContaining({ actorKind: "system", table: "invitations" }));
    expect(last.before).toBeUndefined();
    expect(window.location.search).toBe("?actorKind=system&table=invitations");
  });

  it("WSP-91 opening a filtered URL applies its filters", async () => {
    const auditEvents = vi.fn<ApiClient["auditEvents"]>(async () => ok([]));
    setup("admin", auditEvents, "/audit?actorKind=agent&from=2026-12-01&to=2026-12-09");

    await waitFor(() => expect(auditEvents).toHaveBeenCalled());
    expect((screen.getByLabelText("Actor kind") as HTMLSelectElement).value).toBe("agent");
    expect((screen.getByLabelText("From") as HTMLInputElement).value).toBe("2026-12-01");
    expect((screen.getByLabelText("To") as HTMLInputElement).value).toBe("2026-12-09");
    // start of 1 December and end of 9 December in the browser's time zone
    expect(queryOfCall(auditEvents, 0)).toEqual(
      expect.objectContaining({
        actorKind: "agent",
        from: new Date(2026, 11, 1, 0, 0, 0, 0).toISOString(),
        to: new Date(2026, 11, 9, 23, 59, 59, 999).toISOString(),
      }),
    );
  });

  it("WSP-92 load more appends the next page", async () => {
    const auditEvents = vi
      .fn<ApiClient["auditEvents"]>()
      .mockResolvedValueOnce(ok(events(1, 50), "c50"))
      .mockResolvedValueOnce(ok(events(51, 10)));
    setup("admin", auditEvents);

    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));

    await waitFor(() => expect(dataRows()).toBe(60));
    expect(queryOfCall(auditEvents, 1)).toEqual(expect.objectContaining({ before: "c50" }));
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("WSP-92 a failed load more keeps the rows shown", async () => {
    const auditEvents = vi
      .fn<ApiClient["auditEvents"]>()
      .mockResolvedValueOnce(ok(events(1, 50), "c50"))
      .mockResolvedValueOnce({ kind: "error" });
    setup("admin", auditEvents);

    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(dataRows()).toBe(50);
    expect(queryOfCall(auditEvents, 1)).toEqual(expect.objectContaining({ before: "c50" }));
  });

  it("WSP-93 a member gets the admins-only message", async () => {
    const auditEvents = vi.fn<ApiClient["auditEvents"]>(async () => ok(events(1, 3)));
    setup("member", auditEvents);

    expect(await screen.findByText("Only admins can see the audit log.")).toBeTruthy();
    expect(screen.queryAllByRole("row")).toHaveLength(0);
    expect(screen.queryByRole("link", { name: "Audit log" })).toBeNull();
    expect(auditEvents).not.toHaveBeenCalled();

    cleanup();
    setup("admin", vi.fn(async () => ({ kind: "forbidden" as const })));
    expect(await screen.findByText("Only admins can see the audit log.")).toBeTruthy();
    expect(screen.queryAllByRole("row")).toHaveLength(0);
  });

  it("WSP-94 an API failure shows an error and no stale rows", async () => {
    const auditEvents = vi.fn<ApiClient["auditEvents"]>(async (q) =>
      q.actorKind === "agent" ? { kind: "error" } : ok(events(1, 3)),
    );
    setup("admin", auditEvents);
    await waitFor(() => expect(dataRows()).toBe(3));

    fireEvent.change(screen.getByLabelText("Actor kind"), { target: { value: "agent" } });

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.queryAllByRole("row")).toHaveLength(0);
  });

  it("WSP-94 no matching events", async () => {
    setup("admin", vi.fn(async () => ok([])));
    expect(await screen.findByText("No events match these filters.")).toBeTruthy();
  });
});
