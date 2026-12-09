import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompanyView, ContactView, MeResponse, WorkspaceRole } from "@mycrm/shared";
import type { ApiClient, EvidenceApi, RecordsApi } from "./api";
import { Root } from "./Root";

const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";
const ID3 = "33333333-3333-4333-8333-333333333333";
const COMPANY_ID = "99999999-9999-4999-8999-999999999999";
const STAMP = "2026-12-01T00:00:00.000Z";

const acme: CompanyView = { id: COMPANY_ID, name: "Acme Corp", domain: "acme.test", createdAt: STAMP, updatedAt: STAMP };

const contact = (over: Partial<ContactView> = {}): ContactView => ({
  id: ID1,
  companyId: null,
  firstName: "Ana",
  lastName: "Lee",
  email: "ana@acme.test",
  phone: null,
  title: null,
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
  return {
    listContacts: vi.fn(async () => ({ kind: "ok" as const, value: { items: [], next: null } })),
    getContact: vi.fn(async () => ({ kind: "ok" as const, value: contact() })),
    createContact: vi.fn(async () => ({ kind: "ok" as const, value: contact() })),
    updateContact: vi.fn(async () => ({ kind: "ok" as const, value: contact() })),
    listCompanies: vi.fn(async () => ({ kind: "ok" as const, value: { items: [acme], next: null } })),
    getCompany: vi.fn(async () => ({ kind: "ok" as const, value: acme })),
    createCompany: vi.fn(async () => ({ kind: "ok" as const, value: acme })),
    updateCompany: vi.fn(async () => ({ kind: "ok" as const, value: acme })),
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

const at = (path: string) => window.history.replaceState(null, "", path);

function open(path: string, rec: RecordsApi, role: WorkspaceRole = "member", navigate = vi.fn()) {
  at(path);
  render(<Root api={api(role)} records={rec} navigate={navigate} />);
  return navigate;
}

afterEach(cleanup);

describe("ContactsPage value history", () => {
  it("EVD-36 the History button on a contact field opens that field's panel", async () => {
    const history = vi.fn(async (_table: string, _id: string, field: string) => ({
      kind: "ok" as const,
      value: {
        items: [
          {
            id: `h-${field}`,
            kind: "person" as const,
            value: `stored-under-${field}`,
            editedBy: null,
            createdAt: "2026-12-02T10:00:00.000Z",
          },
        ],
        next: null,
      },
    }));
    const value = vi.fn(async () => ({ kind: "ok" as const, value: null }));
    const evidence: EvidenceApi = { value, history };
    at(`/contacts/${ID1}`);
    const withPhone = records({ getContact: vi.fn(async () => ({ kind: "ok" as const, value: contact({ phone: "555-0100" }) })) });
    render(<Root api={api()} records={withPhone} evidence={evidence} navigate={vi.fn()} />);

    // firstName, lastName, email, phone, title
    const buttons = await screen.findAllByRole("button", { name: /^history$/i });
    expect(buttons).toHaveLength(5);
    expect(screen.getAllByRole("button", { name: /why\?/i })).toHaveLength(5);

    const rowOf = (label: string) => (screen.getByText(label, { selector: "dt" }).nextElementSibling as HTMLElement);
    const historyIn = (label: string) => within(rowOf(label)).getByRole("button", { name: /^history$/i });

    fireEvent.click(historyIn("First name") as HTMLElement);
    expect(await screen.findByText(/stored-under-firstName/)).toBeTruthy();
    fireEvent.click(historyIn("Phone") as HTMLElement);
    expect(await screen.findByText(/stored-under-phone/)).toBeTruthy();

    expect(history.mock.calls.map((c) => c[2])).toEqual(["firstName", "phone"]);
    expect(history.mock.calls.every((c) => c[0] === "contacts" && c[1] === ID1)).toBe(true);
    expect(screen.queryByText(/stored-under-firstName/)).toBeNull();
    expect(screen.queryAllByText(/stored-under-/)).toHaveLength(1);

    // the Why? button of the same row asks for the same key
    fireEvent.click(within(rowOf("Phone")).getByRole("button", { name: /why\?/i }));
    await waitFor(() => expect(value).toHaveBeenCalledWith("contacts", ID1, "phone"));
  });
});

describe("ContactsPage", () => {
  it("REC-10 the contacts page lists contacts and shows an empty state", async () => {
    const rec = records({
      listContacts: vi.fn(async () => ({
        kind: "ok" as const,
        value: {
          items: [
            contact({ id: ID1, firstName: "Ana", lastName: "Lee", email: "ana@acme.test", companyId: COMPANY_ID }),
            contact({ id: ID2, firstName: "Bo", lastName: "Kim", email: "bo@other.test" }),
          ],
          next: null,
        },
      })),
    });
    open("/contacts", rec);
    expect(await screen.findByText("Ana Lee")).toBeTruthy();
    expect(screen.getByText("Bo Kim")).toBeTruthy();
    expect(screen.getByText("ana@acme.test")).toBeTruthy();
    expect(screen.getByText("bo@other.test")).toBeTruthy();
    expect(await screen.findByText("Acme Corp")).toBeTruthy();
    expect(screen.queryByText("No contacts yet.")).toBeNull();

    cleanup();
    open("/contacts", records());
    expect(await screen.findByText("No contacts yet.")).toBeTruthy();
  });

  it("REC-10 the contacts page loads more and a failed load keeps the rows", async () => {
    const listContacts = vi
      .fn<RecordsApi["listContacts"]>()
      .mockResolvedValueOnce({ kind: "ok", value: { items: [contact({ id: ID1, firstName: "Ana", lastName: "One" })], next: "cur1" } })
      .mockResolvedValueOnce({ kind: "error", message: "Try again later." })
      .mockResolvedValueOnce({ kind: "ok", value: { items: [contact({ id: ID2, firstName: "Bo", lastName: "Two" })], next: null } });
    open("/contacts", records({ listContacts }));

    expect(await screen.findByText("Ana One")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Try again later.");
    expect(listContacts).toHaveBeenLastCalledWith("cur1");
    expect(screen.getByText("Ana One")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Bo Two")).toBeTruthy();
    expect(screen.getByText("Ana One")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Load more" })).toBeNull());
  });

  it("REC-10 a failed contacts list shows an error with retry and no rows", async () => {
    const listContacts = vi
      .fn<RecordsApi["listContacts"]>()
      .mockResolvedValueOnce({ kind: "error", message: "Unavailable." })
      .mockResolvedValue({ kind: "ok", value: { items: [contact()], next: null } });
    open("/contacts", records({ listContacts }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText("Ana Lee")).toBeNull();
    expect(screen.queryByText("No contacts yet.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Ana Lee")).toBeTruthy();
  });

  it("REC-11 creating a contact posts and opens its detail", async () => {
    const createContact = vi.fn(async () => ({ kind: "ok" as const, value: contact({ id: ID3 }) }));
    const navigate = open("/contacts/new", records({ createContact }));

    fireEvent.change(await screen.findByLabelText(/first name/i), { target: { value: "Ana" } });
    fireEvent.change(screen.getByLabelText(/last name/i), { target: { value: "Lee" } });
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "ana@acme.test" } });
    fireEvent.click(screen.getByRole("button", { name: /save|create/i }));

    await waitFor(() => expect(navigate).toHaveBeenCalledWith(`/contacts/${ID3}`));
    expect(createContact).toHaveBeenCalledTimes(1);
    expect(createContact).toHaveBeenCalledWith(
      expect.objectContaining({ firstName: "Ana", lastName: "Lee", email: "ana@acme.test" }),
    );
  });

  it("REC-11 a rejected contact create shows the error and keeps the inputs", async () => {
    const createContact = vi.fn(async () => ({ kind: "error" as const, message: "Enter a valid email address." }));
    const navigate = open("/contacts/new", records({ createContact }));

    fireEvent.change(await screen.findByLabelText(/first name/i), { target: { value: "Ana" } });
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: /save|create/i }));

    expect((await screen.findByRole("alert")).textContent).toContain("Enter a valid email address.");
    expect((screen.getByLabelText(/first name/i) as HTMLInputElement).value).toBe("Ana");
    expect((screen.getByLabelText(/email/i) as HTMLInputElement).value).toBe("nope");
    expect(navigate).not.toHaveBeenCalled();
  });

  it("REC-11 editing a contact prefills and saves", async () => {
    const updateContact = vi.fn(async () => ({ kind: "ok" as const, value: contact({ lastName: "Lee" }) }));
    const getContact = vi.fn(async () => ({
      kind: "ok" as const,
      value: contact({ id: ID1, firstName: "Ana", lastName: null, email: "ana@acme.test" }),
    }));
    const navigate = open(`/contacts/${ID1}/edit`, records({ getContact, updateContact }));

    const first = (await screen.findByDisplayValue("Ana")) as HTMLInputElement;
    expect(first).toBeTruthy();
    expect(screen.getByDisplayValue("ana@acme.test")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/last name/i), { target: { value: "Lee" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(navigate).toHaveBeenCalledWith(`/contacts/${ID1}`));
    expect(updateContact).toHaveBeenCalledWith(ID1, expect.objectContaining({ lastName: "Lee" }));
  });

  it("REC-12 the contact detail shows every field and a missing contact says not found", async () => {
    const full = contact({
      id: ID1,
      firstName: "Ana",
      lastName: "Lee",
      email: "ana@acme.test",
      phone: "555-0101",
      title: "CTO",
      companyId: COMPANY_ID,
    });
    open(`/contacts/${ID1}`, records({ getContact: vi.fn(async () => ({ kind: "ok" as const, value: full })) }));
    expect(await screen.findByText("Ana Lee")).toBeTruthy();
    expect(screen.getByText("ana@acme.test")).toBeTruthy();
    expect(screen.getByText("555-0101")).toBeTruthy();
    expect(screen.getByText("CTO")).toBeTruthy();
    expect(await screen.findByText("Acme Corp")).toBeTruthy();
    const edit = screen.getByRole("link", { name: /edit/i });
    expect(edit.getAttribute("href")).toBe(`/contacts/${ID1}/edit`);

    cleanup();
    open(`/contacts/${ID1}`, records({ getContact: vi.fn(async () => ({ kind: "not_found" as const })) }));
    expect(await screen.findByText("Contact not found.")).toBeTruthy();

    cleanup();
    const rec = records();
    open("/contacts/not-a-uuid", rec);
    expect(await screen.findByText("Contact not found.")).toBeTruthy();
    expect(rec.getContact).not.toHaveBeenCalled();
  });
});
