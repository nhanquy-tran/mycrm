import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompanyView, MeResponse } from "@mycrm/shared";
import type { ApiClient, RecordsApi } from "./api";
import { Root } from "./Root";

const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";
const STAMP = "2026-12-01T00:00:00.000Z";

const company = (over: Partial<CompanyView> = {}): CompanyView => ({
  id: ID1,
  name: "Acme",
  domain: "acme.test",
  createdAt: STAMP,
  updatedAt: STAMP,
  ...over,
});

const me: MeResponse = {
  user: { id: "u1", email: "member@acme.test", displayName: null },
  workspace: { id: "w1", name: "Workspace" },
  role: "member",
};

const api = (): ApiClient => ({
  me: vi.fn(async () => ({ kind: "ok" as const, me })),
  signOut: vi.fn(async () => true),
  auditEvents: vi.fn(async () => ({ kind: "error" as const })),
});

function records(over: Partial<RecordsApi> = {}): RecordsApi {
  return {
    listContacts: vi.fn(async () => ({ kind: "ok" as const, value: { items: [], next: null } })),
    getContact: vi.fn(async () => ({ kind: "not_found" as const })),
    createContact: vi.fn(async () => ({ kind: "error" as const, message: "unused" })),
    updateContact: vi.fn(async () => ({ kind: "error" as const, message: "unused" })),
    listCompanies: vi.fn(async () => ({ kind: "ok" as const, value: { items: [company()], next: null } })),
    getCompany: vi.fn(async () => ({ kind: "ok" as const, value: company() })),
    createCompany: vi.fn(async () => ({ kind: "ok" as const, value: company({ id: ID2, name: "Globex" }) })),
    updateCompany: vi.fn(async () => ({ kind: "ok" as const, value: company() })),
    listPipelineStages: vi.fn(async () => ({ kind: "ok" as const, value: { items: [], next: null } })),
    listDeals: vi.fn(async () => ({ kind: "ok" as const, value: { items: [], next: null } })),
    getDeal: vi.fn(async () => ({ kind: "not_found" as const })),
    createDeal: vi.fn(async () => ({ kind: "error" as const, message: "unused" })),
    updateDeal: vi.fn(async () => ({ kind: "error" as const, message: "unused" })),
    moveDeal: vi.fn(async () => ({ kind: "error" as const, message: "unused" })),
    listTasks: vi.fn(async () => ({ kind: "ok" as const, value: { items: [], next: null } })),
    getTask: vi.fn(async () => ({ kind: "not_found" as const })),
    createTask: vi.fn(async () => ({ kind: "error" as const, message: "unused" })),
    updateTask: vi.fn(async () => ({ kind: "error" as const, message: "unused" })),
    ...over,
  };
}

function open(path: string, rec: RecordsApi) {
  window.history.replaceState(null, "", path);
  const navigate = vi.fn();
  render(<Root api={api()} records={rec} navigate={navigate} />);
  return navigate;
}

afterEach(cleanup);

describe("CompaniesPage", () => {
  it("REC-13 the companies page lists, creates and reports a duplicate name", async () => {
    const createCompany = vi
      .fn<RecordsApi["createCompany"]>()
      .mockResolvedValueOnce({ kind: "ok", value: company({ id: ID2, name: "Globex" }) })
      .mockResolvedValueOnce({ kind: "error", message: "A company with this name already exists." });
    const rec = records({ createCompany });

    open("/companies", rec);
    expect(await screen.findByText("Acme")).toBeTruthy();
    expect(screen.getByText("acme.test")).toBeTruthy();
    cleanup();

    const navigate = open("/companies/new", rec);
    fireEvent.change(await screen.findByLabelText(/name/i), { target: { value: "Globex" } });
    fireEvent.click(screen.getByRole("button", { name: /save|create/i }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(`/companies/${ID2}`));
    expect(createCompany).toHaveBeenCalledWith(expect.objectContaining({ name: "Globex" }));
    cleanup();

    const again = open("/companies/new", rec);
    fireEvent.change(await screen.findByLabelText(/name/i), { target: { value: "Acme" } });
    fireEvent.click(screen.getByRole("button", { name: /save|create/i }));
    expect((await screen.findByRole("alert")).textContent).toContain("already exists");
    expect((screen.getByLabelText(/name/i) as HTMLInputElement).value).toBe("Acme");
    expect(again).not.toHaveBeenCalled();
    expect(createCompany).toHaveBeenCalledTimes(2);
  });

  it("REC-13 editing a company prefills and saves", async () => {
    const updateCompany = vi.fn(async () => ({ kind: "ok" as const, value: company({ domain: "acme.com" }) }));
    const navigate = open(`/companies/${ID1}/edit`, records({ updateCompany }));

    expect(await screen.findByDisplayValue("Acme")).toBeTruthy();
    expect(screen.getByDisplayValue("acme.test")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/domain/i), { target: { value: "acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(navigate).toHaveBeenCalledWith(`/companies/${ID1}`));
    expect(updateCompany).toHaveBeenCalledWith(ID1, expect.objectContaining({ domain: "acme.com" }));
  });
});
