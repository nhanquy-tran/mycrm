import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompanyView, ContactView, DealView, MeResponse, PipelineStageView, WorkspaceRole } from "@mycrm/shared";
import type { ApiClient, RecordsApi } from "./api";
import { Root } from "./Root";

const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";
const ID3 = "33333333-3333-4333-8333-333333333333";
const STAGE_ID = "44444444-4444-4444-8444-444444444444";
const COMPANY_ID = "99999999-9999-4999-8999-999999999999";
const CONTACT_ID = "88888888-8888-4888-8888-888888888888";
const STAMP = "2026-12-01T00:00:00.000Z";

const stage: PipelineStageView = { id: STAGE_ID, name: "Proposal", position: 2, createdAt: STAMP, updatedAt: STAMP };
const acme: CompanyView = { id: COMPANY_ID, name: "Acme Corp", domain: null, createdAt: STAMP, updatedAt: STAMP };
const ana: ContactView = {
  id: CONTACT_ID,
  companyId: null,
  firstName: "Ana",
  lastName: "Lee",
  email: null,
  phone: null,
  title: null,
  createdAt: STAMP,
  updatedAt: STAMP,
};

const deal = (over: Partial<DealView> = {}): DealView => ({
  id: ID1,
  name: "Expansion",
  stageId: null,
  companyId: null,
  contactId: null,
  amount: null,
  createdAt: STAMP,
  updatedAt: STAMP,
  ...over,
});

const meAs = (role: WorkspaceRole): MeResponse => ({
  user: { id: "u1", email: "member@acme.test", displayName: null },
  workspace: { id: "w1", name: "Acme" },
  role,
});

const api = (role: WorkspaceRole = "member"): ApiClient => ({
  me: vi.fn(async () => ({ kind: "ok" as const, me: meAs(role) })),
  signOut: vi.fn(async () => true),
  auditEvents: vi.fn(async () => ({ kind: "error" as const })),
});

function records(over: Partial<RecordsApi> = {}): RecordsApi {
  const page = <T,>(items: T[]) => vi.fn(async () => ({ kind: "ok" as const, value: { items, next: null } }));
  return {
    listContacts: page([ana]),
    getContact: vi.fn(async () => ({ kind: "ok" as const, value: ana })),
    createContact: vi.fn(async () => ({ kind: "ok" as const, value: ana })),
    updateContact: vi.fn(async () => ({ kind: "ok" as const, value: ana })),
    listCompanies: page([acme]),
    getCompany: vi.fn(async () => ({ kind: "ok" as const, value: acme })),
    createCompany: vi.fn(async () => ({ kind: "ok" as const, value: acme })),
    updateCompany: vi.fn(async () => ({ kind: "ok" as const, value: acme })),
    listPipelineStages: page([stage]),
    listDeals: page<DealView>([]),
    getDeal: vi.fn(async () => ({ kind: "ok" as const, value: deal() })),
    createDeal: vi.fn(async () => ({ kind: "ok" as const, value: deal() })),
    updateDeal: vi.fn(async () => ({ kind: "ok" as const, value: deal() })),
    moveDeal: vi.fn(async () => ({ kind: "ok" as const, value: deal() })),
    listTasks: page([]),
    getTask: vi.fn(async () => ({ kind: "not_found" as const })),
    createTask: vi.fn(async () => ({ kind: "error" as const, message: "unused" })),
    updateTask: vi.fn(async () => ({ kind: "error" as const, message: "unused" })),
    ...over,
  };
}

const at = (path: string) => window.history.replaceState(null, "", path);

function open(path: string, rec: RecordsApi, role: WorkspaceRole = "member", navigate = vi.fn()) {
  at(path);
  render(<Root api={api(role)} records={rec} navigate={navigate} />);
  return navigate;
}

afterEach(cleanup);

describe("DealsPage", () => {
  it("REC-30 the deals page lists deals with stage names and loads more", async () => {
    const listDeals = vi
      .fn<RecordsApi["listDeals"]>()
      .mockResolvedValueOnce({
        kind: "ok",
        value: {
          items: [
            deal({ id: ID1, name: "Alpha" }),
            deal({ id: ID2, name: "Beta", stageId: STAGE_ID, amount: "1200.50", companyId: COMPANY_ID }),
          ],
          next: "cur1",
        },
      })
      .mockResolvedValueOnce({ kind: "ok", value: { items: [deal({ id: ID3, name: "Gamma" })], next: null } });
    open("/deals", records({ listDeals }));

    expect(await screen.findByText("Alpha")).toBeTruthy();
    expect(screen.getByText("Beta")).toBeTruthy();
    expect(await screen.findByText("Proposal")).toBeTruthy();
    expect(screen.getByText("1200.50")).toBeTruthy();
    expect(await screen.findByText("Acme Corp")).toBeTruthy();
    expect(screen.getAllByText("No stage")).toHaveLength(1);
    expect(screen.queryByText("null")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Gamma")).toBeTruthy();
    expect(listDeals).toHaveBeenLastCalledWith("cur1");
    expect(screen.getByText("Alpha")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Load more" })).toBeNull());

    cleanup();
    open("/deals", records());
    expect(await screen.findByText("No deals yet.")).toBeTruthy();
  });

  it("REC-30 failed deal loads show an alert and keep the rows", async () => {
    const listDeals = vi
      .fn<RecordsApi["listDeals"]>()
      .mockResolvedValueOnce({ kind: "error", message: "Unavailable." })
      .mockResolvedValueOnce({ kind: "ok", value: { items: [deal({ name: "Alpha" })], next: "cur1" } })
      .mockResolvedValueOnce({ kind: "error", message: "Try again later." });
    open("/deals", records({ listDeals }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText("Alpha")).toBeNull();
    expect(screen.queryByText("No deals yet.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Alpha")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Try again later.");
    expect(screen.getByText("Alpha")).toBeTruthy();
  });

  it("REC-31 creating a deal posts and opens its detail", async () => {
    const createDeal = vi.fn(async () => ({ kind: "ok" as const, value: deal({ id: ID3 }) }));
    const navigate = open("/deals/new", records({ createDeal }));

    fireEvent.change(await screen.findByLabelText(/name/i), { target: { value: "Expansion" } });
    fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: "1200.50" } });
    await screen.findByRole("option", { name: "Proposal" });
    await screen.findByRole("option", { name: "Acme Corp" });
    fireEvent.change(screen.getByLabelText(/stage/i), { target: { value: STAGE_ID } });
    fireEvent.change(screen.getByLabelText(/company/i), { target: { value: COMPANY_ID } });
    fireEvent.click(screen.getByRole("button", { name: /save|create/i }));

    await waitFor(() => expect(navigate).toHaveBeenCalledWith(`/deals/${ID3}`));
    expect(createDeal).toHaveBeenCalledTimes(1);
    expect(createDeal).toHaveBeenCalledWith({
      name: "Expansion",
      amount: "1200.50",
      stageId: STAGE_ID,
      companyId: COMPANY_ID,
      contactId: null,
    });
  });

  it("REC-31 a rejected deal create shows the error and keeps the inputs", async () => {
    const createDeal = vi.fn(async () => ({ kind: "error" as const, message: "Amount must be a number." }));
    const navigate = open("/deals/new", records({ createDeal }));

    fireEvent.change(await screen.findByLabelText(/name/i), { target: { value: "Expansion" } });
    fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: /save|create/i }));

    expect((await screen.findByRole("alert")).textContent).toContain("Amount must be a number.");
    expect((screen.getByLabelText(/name/i) as HTMLInputElement).value).toBe("Expansion");
    expect((screen.getByLabelText(/amount/i) as HTMLInputElement).value).toBe("abc");
    expect(navigate).not.toHaveBeenCalled();
  });

  it("REC-31 editing a deal prefills and saves", async () => {
    const getDeal = vi.fn(async () => ({
      kind: "ok" as const,
      value: deal({ id: ID1, name: "Expansion", amount: "50" }),
    }));
    const updateDeal = vi.fn(async () => ({ kind: "ok" as const, value: deal({ name: "Renewal" }) }));
    const navigate = open(`/deals/${ID1}/edit`, records({ getDeal, updateDeal }));

    expect(await screen.findByDisplayValue("Expansion")).toBeTruthy();
    expect(screen.getByDisplayValue("50")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: "Renewal" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(navigate).toHaveBeenCalledWith(`/deals/${ID1}`));
    expect(updateDeal).toHaveBeenCalledTimes(1);
    expect(updateDeal).toHaveBeenCalledWith(ID1, expect.objectContaining({ name: "Renewal" }));
  });

  it("REC-32 the deal detail shows every field and a missing deal says not found", async () => {
    const full = deal({
      id: ID1,
      name: "Expansion",
      stageId: STAGE_ID,
      amount: "1200.50",
      companyId: COMPANY_ID,
      contactId: CONTACT_ID,
    });
    open(`/deals/${ID1}`, records({ getDeal: vi.fn(async () => ({ kind: "ok" as const, value: full })) }));
    expect(await screen.findByText("Expansion")).toBeTruthy();
    expect(await screen.findByText("Proposal")).toBeTruthy();
    expect(screen.getByText("1200.50")).toBeTruthy();
    expect(await screen.findByText("Acme Corp")).toBeTruthy();
    expect(await screen.findByText("Ana Lee")).toBeTruthy();
    expect(screen.getByRole("link", { name: /edit/i }).getAttribute("href")).toBe(`/deals/${ID1}/edit`);

    cleanup();
    open(`/deals/${ID1}`, records({ getDeal: vi.fn(async () => ({ kind: "not_found" as const })) }));
    expect(await screen.findByText("Deal not found.")).toBeTruthy();

    cleanup();
    const rec = records();
    open("/deals/not-a-uuid", rec);
    expect(await screen.findByText("Deal not found.")).toBeTruthy();
    expect(rec.getDeal).not.toHaveBeenCalled();
  });
});
