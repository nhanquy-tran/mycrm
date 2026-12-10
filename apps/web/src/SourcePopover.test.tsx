import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompanyView, ContactView, FieldEvidenceView, MeResponse } from "@mycrm/shared";
import type { ApiClient, EvidenceApi, EvidenceResult, RecordsApi } from "./api";
import type { CustomisationApi } from "./customisationApi";
import { Root } from "./Root";

const ID1 = "11111111-1111-4111-8111-111111111111";
const STAMP = "2026-12-01T00:00:00.000Z";

const company: CompanyView = { id: ID1, name: "Acme Corp", domain: "acme.test", createdAt: STAMP, updatedAt: STAMP };

const contact = (over: Partial<ContactView> = {}): ContactView => ({
  id: ID1,
  companyId: null,
  firstName: "Ana",
  lastName: "Lee",
  email: "ana@acme.test",
  phone: "555-0100",
  title: "Buyer",
  createdAt: STAMP,
  updatedAt: STAMP,
  ...over,
});

const evidence = (over: Partial<FieldEvidenceView> = {}): FieldEvidenceView => ({
  value: "ana@acme.test",
  quote: "reach me at ana@acme.test",
  model: "m1",
  task: "extract-contact",
  sourceType: "message",
  confidence: 0.9,
  createdAt: "2026-12-01T10:00:00.000Z",
  ...over,
});

const me: MeResponse = {
  user: { id: "u1", email: "member@acme.test", displayName: null },
  workspace: { id: "w1", name: "Acme" },
  role: "member",
};

const api = (): ApiClient => ({
  me: vi.fn(async () => ({ kind: "ok" as const, me })),
  signOut: vi.fn(async () => true),
  auditEvents: vi.fn(async () => ({ kind: "error" as const })),
});

const unused = async () => ({ kind: "error" as const, message: "unused" });
const records = (c: ContactView = contact()): RecordsApi => ({
  listContacts: vi.fn(async () => ({ kind: "ok" as const, value: { items: [c], next: null } })),
  getContact: vi.fn(async () => ({ kind: "ok" as const, value: c })),
  createContact: vi.fn(unused),
  updateContact: vi.fn(unused),
  listCompanies: vi.fn(async () => ({ kind: "ok" as const, value: { items: [company], next: null } })),
  getCompany: vi.fn(async () => ({ kind: "ok" as const, value: company })),
  createCompany: vi.fn(unused),
  updateCompany: vi.fn(unused),
  listPipelineStages: vi.fn(async () => ({ kind: "ok" as const, value: { items: [], next: null } })),
  listDeals: vi.fn(async () => ({ kind: "ok" as const, value: { items: [], next: null } })),
  getDeal: vi.fn(async () => ({ kind: "not_found" as const })),
  createDeal: vi.fn(unused),
  updateDeal: vi.fn(unused),
  moveDeal: vi.fn(unused),
  listTasks: vi.fn(async () => ({ kind: "ok" as const, value: { items: [], next: null } })),
  getTask: vi.fn(async () => ({ kind: "not_found" as const })),
  createTask: vi.fn(unused),
  updateTask: vi.fn(unused),
});

const evidenceApi = (...results: EvidenceResult[]): EvidenceApi => {
  const queue = [...results];
  return {
    value: vi.fn(async () => queue.shift() ?? queue[0] ?? ({ kind: "ok", value: null } as EvidenceResult)),
    history: vi.fn(async () => ({ kind: "ok" as const, value: { items: [], next: null } })),
  };
};

function open(path: string, ev: EvidenceApi, c?: ContactView) {
  window.history.replaceState(null, "", path);
  const facts = { list: vi.fn(async () => ({ kind: "ok" as const, value: { items: [], next: null } })) };
  const customisation: CustomisationApi = {
    listFields: vi.fn(async () => ({ kind: "ok" as const, value: [] })),
    createField: vi.fn(unused),
    deleteField: vi.fn(unused),
    describeField: vi.fn(unused),
    getValues: vi.fn(async () => ({ kind: "ok" as const, value: [] })),
    setValue: vi.fn(unused),
  };
  render(<Root api={api()} records={records(c)} evidence={ev} facts={facts} customisation={customisation} navigate={vi.fn()} />);
}

// the "Why?" button in the row of a label such as "Email": inside or right after the label's value
const whyFor = async (label: string): Promise<HTMLElement> => {
  const dt = await screen.findByText(label, { selector: "dt" });
  const dd = dt.nextElementSibling as HTMLElement;
  const own = within(dd).queryByRole("button", { name: /why\?/i });
  const next = dd.nextElementSibling as HTMLElement | null;
  const found = own ?? (next && next.tagName !== "DT" ? within(next).queryByRole("button", { name: /why\?/i }) : null);
  if (!found) throw new Error(`no Why? button beside ${label}`);
  return found;
};

afterEach(cleanup);

describe("SourcePopover", () => {
  it("EVD-54 clicking Why? shows the evidence", async () => {
    const ev = evidenceApi({ kind: "ok", value: evidence() });
    open(`/contacts/${ID1}`, ev);
    expect(await screen.findByText("ana@acme.test")).toBeTruthy();
    expect(ev.value).not.toHaveBeenCalled();
    // firstName, lastName, email, phone, title
    expect(screen.getAllByRole("button", { name: /why\?/i })).toHaveLength(5);

    const button = await whyFor("Email");
    fireEvent.click(button);

    expect(await screen.findByText(/reach me at ana@acme\.test/)).toBeTruthy();
    expect(ev.value).toHaveBeenCalledTimes(1);
    expect(ev.value).toHaveBeenCalledWith("contacts", ID1, "email");
    expect(screen.getByText(/m1/)).toBeTruthy();
    expect(screen.getByText(/90%/)).toBeTruthy();
    expect(screen.getByText(/2026/)).toBeTruthy();
    expect(button.getAttribute("aria-expanded")).toBe("true");
  });

  it("CAP-90 a removed quote shows Source removed in the popover", async () => {
    const removed = evidenceApi({ kind: "ok", value: evidence({ quote: null, quoteRemoved: true }) });
    open(`/contacts/${ID1}`, removed);
    fireEvent.click(await whyFor("Email"));
    expect(await screen.findByText("Source removed")).toBeTruthy();
    expect(screen.getByText(/m1/)).toBeTruthy();
    expect(screen.getByText(/90%/)).toBeTruthy();
    expect(document.querySelector("blockquote")).toBeNull();
    cleanup();

    const mismatch = evidenceApi({ kind: "ok", value: evidence({ value: "old@acme.test", quote: null, quoteRemoved: true }) });
    open(`/contacts/${ID1}`, mismatch);
    fireEvent.click(await whyFor("Email"));
    expect(await screen.findByText("No AI source recorded for this value.")).toBeTruthy();
    expect(screen.queryByText("Source removed")).toBeNull();
  });

  it("EVD-54 a company detail has Why? beside name and domain", async () => {
    const ev = evidenceApi({ kind: "ok", value: evidence({ value: "acme.test", quote: "we are at acme.test" }) });
    open(`/companies/${ID1}`, ev);
    expect(await screen.findByText("acme.test")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /why\?/i })).toHaveLength(2);
    fireEvent.click(await whyFor("Domain"));
    expect(await screen.findByText(/we are at acme\.test/)).toBeTruthy();
    expect(ev.value).toHaveBeenCalledWith("companies", ID1, "domain");
  });

  it("EVD-55 no evidence, a mismatch, a null value and an empty field show no AI source", async () => {
    const none = "No AI source recorded for this value.";

    const missing = evidenceApi({ kind: "ok", value: null });
    open(`/contacts/${ID1}`, missing);
    fireEvent.click(await whyFor("Email"));
    expect(await screen.findByText(none)).toBeTruthy();
    cleanup();

    const mismatch = evidenceApi({
      kind: "ok",
      value: evidence({ value: "old@acme.test", quote: "old quote text" }),
    });
    open(`/contacts/${ID1}`, mismatch, contact({ email: "new@acme.test" }));
    fireEvent.click(await whyFor("Email"));
    expect(await screen.findByText(none)).toBeTruthy();
    expect(screen.queryByText(/old quote text/)).toBeNull();
    cleanup();

    const nullValue = evidenceApi({ kind: "ok", value: evidence({ value: null, quote: "null quote text" }) });
    open(`/contacts/${ID1}`, nullValue, contact({ phone: null }));
    fireEvent.click(await whyFor("Phone"));
    expect(await screen.findByText(none)).toBeTruthy();
    expect(screen.queryByText(/null quote text/)).toBeNull();
    cleanup();

    const counting = evidenceApi({ kind: "ok", value: evidence({ value: "", quote: "blank quote text" }) });
    open(`/contacts/${ID1}`, counting, contact({ title: null }));
    fireEvent.click(await whyFor("Title"));
    expect(await screen.findByText(none)).toBeTruthy();
    expect(screen.queryByText(/blank quote text/)).toBeNull();
    expect(counting.value).not.toHaveBeenCalled();
  });

  it("EVD-56 a quote containing markup is shown literally", async () => {
    const quote = "<img src=x onerror=alert(1)> [link](http://evil.test)";
    open(`/contacts/${ID1}`, evidenceApi({ kind: "ok", value: evidence({ quote }) }));
    fireEvent.click(await whyFor("Email"));
    expect(await screen.findByText(/onerror=alert\(1\)/)).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector('a[href*="evil.test"]')).toBeNull();
    expect(screen.getByText(/\[link\]\(http:\/\/evil\.test\)/)).toBeTruthy();
  });

  it("EVD-57 a failed load shows Retry, and Escape closes", async () => {
    const ev = evidenceApi({ kind: "error", message: "boom" }, { kind: "ok", value: evidence() });
    open(`/contacts/${ID1}`, ev);
    fireEvent.click(await whyFor("Email"));

    const alert = await screen.findByRole("alert");
    expect(screen.getByText("ana@acme.test")).toBeTruthy();
    fireEvent.click(within(alert).getByRole("button", { name: /retry/i }));

    expect(await screen.findByText(/reach me at ana@acme\.test/)).toBeTruthy();
    expect(ev.value).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByText(/reach me at ana@acme\.test/)).toBeNull());
  });

  it("EVD-57 a second click on the button closes the popover", async () => {
    open(`/contacts/${ID1}`, evidenceApi({ kind: "ok", value: evidence() }));
    const button = await whyFor("Email");
    fireEvent.click(button);
    expect(await screen.findByText(/reach me at ana@acme\.test/)).toBeTruthy();
    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByText(/reach me at ana@acme\.test/)).toBeNull());
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });
});
