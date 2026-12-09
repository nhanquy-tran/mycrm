import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AtRiskDealView, BriefTaskView, BriefView, MeResponse } from "@mycrm/shared";
import type { ApiClient, BriefApi, BriefResult } from "./api";
import { Root } from "./Root";

const CONTACT_ID = "88888888-8888-4888-8888-888888888888";
const DEAL_ID = "55555555-5555-4555-8555-555555555555";
const OTHER_DEAL_ID = "66666666-6666-4666-8666-666666666666";

const me: MeResponse = {
  user: { id: "u1", email: "ana@acme.test", displayName: null },
  workspace: { id: "w1", name: "Acme" },
  role: "viewer",
};

const api = (): ApiClient => ({
  me: vi.fn(async () => ({ kind: "ok" as const, me })),
  signOut: vi.fn(async () => true),
  auditEvents: vi.fn(async () => ({ kind: "error" as const })),
});

const task = (over: Partial<BriefTaskView>): BriefTaskView => ({
  id: "t1",
  title: "Task",
  dueAt: "2026-12-08T09:00:00.000Z",
  dealId: null,
  contactId: null,
  companyId: null,
  ...over,
});

const deal = (over: Partial<AtRiskDealView>): AtRiskDealView => ({
  id: DEAL_ID,
  name: "Expansion",
  stageName: "Proposal",
  companyName: "Acme Corp",
  amount: null,
  reasons: ["no_activity"],
  lastActivity: null,
  reason: "Quiet for a while",
  reasonSource: "rules",
  ...over,
});

const view = (over: Partial<BriefView> = {}): BriefView => ({
  generatedAt: "2026-12-09T08:00:00.000Z",
  truncated: false,
  tasks: [],
  atRisk: [],
  ...over,
});

const brief = (...results: BriefResult[]): BriefApi => {
  const get = vi.fn<BriefApi["get"]>();
  for (const r of results) get.mockResolvedValueOnce(r);
  return { get };
};

const ok = (over: Partial<BriefView> = {}): BriefResult => ({ kind: "ok", value: view(over) });

function renderHome(b: BriefApi, navigate = vi.fn()) {
  window.history.replaceState(null, "", "/");
  render(<Root api={api()} brief={b} navigate={navigate} />);
  return navigate;
}

afterEach(cleanup);

describe("BriefPage", () => {
  it("BRF-10 the home page lists today's tasks with links", async () => {
    renderHome(
      brief(
        ok({
          tasks: [
            task({ id: "t1", title: "Overdue call", contactId: CONTACT_ID, dueAt: "2026-12-07T09:00:00.000Z" }),
            task({ id: "t2", title: "Send quote", dealId: DEAL_ID }),
          ],
        }),
      ),
    );
    const first = await screen.findByText("Overdue call");
    const second = screen.getByText("Send quote");
    expect(first.closest("a")?.getAttribute("href")).toBe(`/contacts/${CONTACT_ID}`);
    expect(second.closest("a")?.getAttribute("href")).toBe(`/deals/${DEAL_ID}`);
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Today" })).toBeTruthy();
  });

  it("BRF-10 a task with no link and an empty brief", async () => {
    renderHome(brief(ok({ tasks: [task({ title: "Plan the week" })] })));
    const title = await screen.findByText("Plan the week");
    expect(title.closest("a")).toBeNull();
    cleanup();

    renderHome(brief(ok()));
    expect(await screen.findByText("Nothing needs you today.")).toBeTruthy();
  });

  it("BRF-11 an at-risk deal shows its reasons and sentence", async () => {
    renderHome(
      brief(
        ok({
          atRisk: [
            deal({
              reasons: ["no_activity", "overdue_tasks"],
              lastActivity: { kind: "note", at: "2026-11-19T09:00:00.000Z" },
              reason: "Gone quiet <b>x</b>",
            }),
          ],
        }),
      ),
    );
    const name = await screen.findByText("Expansion");
    expect(name.closest("a")?.getAttribute("href")).toBe(`/deals/${DEAL_ID}`);
    expect(screen.getByText("No activity for 14 days")).toBeTruthy();
    expect(screen.getByText("Overdue task")).toBeTruthy();
    expect(screen.getByText("Proposal", { exact: false })).toBeTruthy();
    expect(screen.getByText("Acme Corp", { exact: false })).toBeTruthy();
    expect(screen.getByText(/note/i)).toBeTruthy();
    expect(screen.getByText("Gone quiet <b>x</b>")).toBeTruthy();
    expect(screen.queryByText("No recorded activity")).toBeNull();
  });

  it("BRF-11 a deal with no activity and a truncated list", async () => {
    renderHome(brief(ok({ truncated: true, atRisk: [deal({ id: OTHER_DEAL_ID, lastActivity: null })] })));
    expect(await screen.findByText("No recorded activity")).toBeTruthy();
    expect(screen.getByText("More deals may be at risk than are shown.")).toBeTruthy();
  });

  it("BRF-12 a 401 goes to sign-in", async () => {
    const navigate = renderHome(brief({ kind: "unauthenticated" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/sign-in"));
    expect(screen.queryByText("Nothing needs you today.")).toBeNull();
  });

  it("BRF-12 a failure shows an alert and Retry reloads", async () => {
    const b = brief({ kind: "unavailable" }, ok({ tasks: [task({ title: "Call back" })] }));
    renderHome(b);
    const alert = await screen.findByText("We couldn't load your brief.");
    expect(alert.closest('[role="alert"]')).not.toBeNull();
    expect(screen.queryByText("Call back")).toBeNull();
    expect(screen.queryByText("Nothing needs you today.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Call back")).toBeTruthy();
    expect(screen.queryByText("We couldn't load your brief.")).toBeNull();
    expect(b.get).toHaveBeenCalledTimes(2);
  });
});
