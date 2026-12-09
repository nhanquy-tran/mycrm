import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompanyView, ContactView, MeResponse } from "@mycrm/shared";
import type { ApiClient, FactsApi, RecordsApi } from "./api";
import { Root } from "./Root";

const ID1 = "11111111-1111-4111-8111-111111111111";
const COMPANY_ID = "99999999-9999-4999-8999-999999999999";
const STAMP = "2026-12-01T00:00:00.000Z";

const acme: CompanyView = { id: COMPANY_ID, name: "Acme Corp", domain: "acme.test", createdAt: STAMP, updatedAt: STAMP };
const ana: ContactView = {
  id: ID1,
  companyId: null,
  firstName: "Ana",
  lastName: "Lee",
  email: "ana@acme.test",
  phone: null,
  title: null,
  createdAt: STAMP,
  updatedAt: STAMP,
};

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

const records = (): RecordsApi =>
  ({
    getContact: vi.fn(async () => ({ kind: "ok" as const, value: ana })),
    getCompany: vi.fn(async () => ({ kind: "ok" as const, value: acme })),
    listContacts: vi.fn(async () => ({ kind: "ok" as const, value: { items: [ana], next: null } })),
    listCompanies: vi.fn(async () => ({ kind: "ok" as const, value: { items: [acme], next: null } })),
    listPipelineStages: vi.fn(async () => ({ kind: "ok" as const, value: { items: [], next: null } })),
  }) as unknown as RecordsApi;

const facts = (object: string): FactsApi => ({
  list: vi.fn(async () => ({
    kind: "ok" as const,
    value: {
      items: [{ id: "f1", predicate: "stage", object, validFrom: STAMP, validTo: null, retiredAt: null, source: "person" as const }],
      next: null,
    },
  })),
});

const at = (path: string) => window.history.replaceState(null, "", path);

afterEach(cleanup);

describe("facts panel wiring", () => {
  it("MEM-26 contact and company detail views show their facts", async () => {
    const f = facts("Warm lead");

    at(`/contacts/${ID1}`);
    const contactView = render(<Root api={api()} records={records()} facts={f} navigate={vi.fn()} />);
    expect(await screen.findByText(/Warm lead/)).toBeTruthy();
    expect(f.list).toHaveBeenCalledWith("contacts", ID1, expect.anything());
    contactView.unmount();

    at(`/companies/${COMPANY_ID}`);
    render(<Root api={api()} records={records()} facts={f} navigate={vi.fn()} />);
    await waitFor(() => expect(f.list).toHaveBeenCalledWith("companies", COMPANY_ID, expect.anything()));
    expect(await screen.findByText(/Warm lead/)).toBeTruthy();
  });
});
