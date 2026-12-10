import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MeResponse, PlanUsageView, WorkspaceRole } from "@mycrm/shared";
import type { ApiClient, ProposalsApi } from "./api";
import type { PlanApi } from "./planApi";
import { Root } from "./Root";
import { WorkspaceHeader } from "./WorkspaceHeader";

const meAs = (role: WorkspaceRole): MeResponse => ({
  user: { id: "u1", email: "ana@acme.test", displayName: null },
  workspace: { id: "w1", name: "Acme" },
  role,
});

afterEach(cleanup);

describe("WorkspaceHeader", () => {
  it("WSP-93 the header shows the Audit log link to admins only", () => {
    for (const role of ["member", "viewer"] as const) {
      render(<WorkspaceHeader me={meAs(role)} onSignOut={vi.fn(async () => {})} />);
      expect(screen.queryByRole("link", { name: "Audit log" })).toBeNull();
      cleanup();
    }
    render(<WorkspaceHeader me={meAs("admin")} onSignOut={vi.fn(async () => {})} />);
    expect(screen.getByRole("link", { name: "Audit log" }).getAttribute("href")).toBe("/audit");
  });

  it("BRF-14 a viewer sees the Brief link", () => {
    render(<WorkspaceHeader me={meAs("viewer")} onSignOut={vi.fn(async () => {})} />);
    expect(screen.getByRole("link", { name: "Brief" }).getAttribute("href")).toBe("/");
  });

  it("DEC-17 every role sees the Autonomy link", () => {
    for (const role of ["admin", "member", "viewer"] as const) {
      render(<WorkspaceHeader me={meAs(role)} onSignOut={vi.fn(async () => {})} />);
      expect(screen.getByRole("link", { name: "Autonomy" }).getAttribute("href")).toBe("/settings/autonomy");
      cleanup();
    }
  });

  it("DEC-47 count, 99+, failure and viewer", async () => {
    const rows = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: `p${i}`,
        actionClass: "merge" as const,
        summary: "s",
        sourceType: "message" as const,
        sourceId: "m",
        evidenceQuote: "q",
        status: "pending" as const,
        createdAt: "2026-12-09T08:00:00.000Z",
        decidedBy: null,
        decidedAt: null,
        rejectReason: null,
        undoable: false,
        undoneBy: null,
        undoneAt: null,
      }));
    const list = vi
      .fn<ProposalsApi["list"]>()
      .mockResolvedValueOnce({ kind: "ok", rows: rows(3), next: null })
      .mockResolvedValueOnce({ kind: "ok", rows: rows(100), next: "more" })
      .mockResolvedValueOnce({ kind: "error" });
    const proposals: ProposalsApi = { list, decide: vi.fn() };
    const header = (role: WorkspaceRole) => (
      <WorkspaceHeader me={meAs(role)} onSignOut={vi.fn(async () => {})} proposals={proposals} />
    );

    render(header("member"));
    const link = await screen.findByRole("link", { name: "Inbox (3)" });
    expect(link.getAttribute("href")).toBe("/inbox");
    cleanup();
    render(header("admin"));
    await screen.findByRole("link", { name: "Inbox (99+)" });
    cleanup();
    render(header("member"));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(3));
    expect((await screen.findByRole("link", { name: "Inbox" })).getAttribute("href")).toBe("/inbox");
    for (const call of list.mock.calls) expect(call[0]).toEqual(expect.objectContaining({ limit: 100 }));
    cleanup();

    render(header("viewer"));
    expect(screen.queryByRole("link", { name: /^Inbox/ })).toBeNull();
    expect(list).toHaveBeenCalledTimes(3);
  });

  it("ASK-18 route and header link", () => {
    for (const role of ["admin", "member", "viewer"] as const) {
      render(<WorkspaceHeader me={meAs(role)} onSignOut={vi.fn(async () => {})} />);
      const links = screen.getAllByRole("link").map((l) => l.textContent);
      expect(screen.getByRole("link", { name: "Ask" }).getAttribute("href")).toBe("/ask");
      // Ask comes before Contacts
      expect(links.indexOf("Ask")).toBeLessThan(links.indexOf("Contacts"));
      cleanup();
    }
  });

  it("PLN-47 the Plan link shows for members and admins only", async () => {
    for (const role of ["admin", "member"] as const) {
      render(<WorkspaceHeader me={meAs(role)} onSignOut={vi.fn(async () => {})} />);
      expect(screen.getByRole("link", { name: "Plan" }).getAttribute("href")).toBe("/settings/plan");
      cleanup();
    }
    render(<WorkspaceHeader me={meAs("viewer")} onSignOut={vi.fn(async () => {})} />);
    expect(screen.queryByRole("link", { name: "Plan" })).toBeNull();
    cleanup();

    window.history.replaceState(null, "", "/settings/plan");
    const api: ApiClient = {
      me: vi.fn(async () => ({ kind: "ok" as const, me: meAs("member") })),
      signOut: vi.fn(async () => true),
      auditEvents: vi.fn(async () => ({ kind: "error" as const })),
    };
    const usage: PlanUsageView = {
      plan: "pro",
      entitlements: { maxDoAndTellClasses: null, allowDoSilently: true, weeklyMemoryReview: true, auditExport: false },
      usage: {
        actionClasses: { used: 2, limit: null, reached: false },
        aiSpend: { month: "2026-12", spentUsd: 4.5, capUsd: 20, percent: 22, state: "normal" },
        people: { count: 3, limit: null },
      },
    };
    const plan: PlanApi = { get: vi.fn(async () => ({ kind: "ok" as const, usage })) };
    const proposals: ProposalsApi = { list: vi.fn(async () => ({ kind: "ok" as const, rows: [], next: null })), decide: vi.fn() };
    render(<Root api={api} plan={plan} proposals={proposals} navigate={vi.fn()} />);
    expect(await screen.findByText("$4.50 of $20.00", { exact: false })).toBeTruthy();
    expect(plan.get).toHaveBeenCalled();
  });

  it("ONB-55 route and header link", () => {
    for (const role of ["viewer", "member", "admin"] as const) {
      render(<WorkspaceHeader me={meAs(role)} onSignOut={vi.fn(async () => {})} />);
      expect(screen.getByRole("link", { name: "Connections" }).getAttribute("href")).toBe("/settings/connections");
      cleanup();
    }
  });
});
