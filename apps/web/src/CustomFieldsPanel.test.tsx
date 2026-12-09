import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyView, ContactView, CustomFieldObject, CustomValue, DealView, MeResponse, WorkspaceRole } from "@mycrm/shared";
import type { ApiClient, RecordsApi } from "./api";
import type { CustomisationApi } from "./customisationApi";
import { CustomFieldsPanel } from "./CustomFieldsPanel";
import { Root } from "./Root";

const REC = "11111111-1111-4111-8111-111111111111";
const STAMP = "2026-12-01T00:00:00.000Z";

const field = (key: string, over: Partial<CustomValue> = {}): CustomValue => ({
  id: `id-${key}`,
  object: "contacts",
  key,
  label: key[0]?.toUpperCase() + key.slice(1),
  type: "text",
  choices: null,
  createdAt: STAMP,
  value: null,
  ...over,
});

function stub(fields: CustomValue[] | "fail", over: Partial<CustomisationApi> = {}): CustomisationApi {
  return {
    listFields: vi.fn(async () => ({ kind: "ok" as const, value: [] })),
    createField: vi.fn(async () => ({ kind: "error" as const, message: "unused" })),
    deleteField: vi.fn(async () => ({ kind: "error" as const, message: "unused" })),
    describeField: vi.fn(async () => ({ kind: "error" as const, message: "unused" })),
    getValues: vi.fn(async () =>
      fields === "fail"
        ? { kind: "error" as const, message: "mycrm is unavailable right now. Please try again shortly." }
        : { kind: "ok" as const, value: fields },
    ),
    setValue: vi.fn(async (_o: CustomFieldObject, _id: string, key: string, value: string | null) => ({ kind: "ok" as const, value: { key, value } })),
    ...over,
  };
}

const panel = (api: CustomisationApi, canWrite = true, canAdmin = false) =>
  render(<CustomFieldsPanel object="contacts" recordId={REC} canWrite={canWrite} canAdmin={canAdmin} api={api} />);

const region = () => screen.findByRole("region", { name: "Custom fields" });

afterEach(cleanup);

describe("CustomFieldsPanel", () => {
  it("CUS-16 each type saves, clears, and a viewer cannot edit", async () => {
    const api = stub([
      field("notes", { label: "Notes", value: "old" }),
      field("seats", { label: "Seats", type: "number" }),
      field("renewal", { label: "Renewal", type: "date" }),
      field("plan", { label: "Plan", type: "choice", choices: ["basic", "pro"] }),
    ]);
    panel(api);
    const box = within(await region());

    const edit = async (label: string, value: string, tag: string, type?: string) => {
      fireEvent.click(box.getByRole("button", { name: `Edit ${label}` }));
      const input = box.getByLabelText(label) as HTMLInputElement | HTMLSelectElement;
      expect(input.tagName).toBe(tag);
      if (type !== undefined) expect((input as HTMLInputElement).type).toBe(type);
      fireEvent.change(input, { target: { value } });
      fireEvent.click(box.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(box.queryByLabelText(label)).toBeNull());
    };

    await edit("Notes", " Hello ", "INPUT", "text");
    await edit("Seats", "20", "INPUT", "number");
    await edit("Renewal", "2026-02-28", "INPUT", "date");
    await edit("Plan", "pro", "SELECT");

    expect(api.setValue).toHaveBeenNthCalledWith(1, "contacts", REC, "notes", "Hello");
    expect(api.setValue).toHaveBeenNthCalledWith(2, "contacts", REC, "seats", "20");
    expect(api.setValue).toHaveBeenNthCalledWith(3, "contacts", REC, "renewal", "2026-02-28");
    expect(api.setValue).toHaveBeenNthCalledWith(4, "contacts", REC, "plan", "pro");
    for (const v of ["Hello", "20", "2026-02-28", "pro"]) expect(box.getByText(v)).toBeTruthy();

    fireEvent.click(box.getByRole("button", { name: "Edit Notes" }));
    fireEvent.click(box.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(api.setValue).toHaveBeenNthCalledWith(5, "contacts", REC, "notes", null));
    await waitFor(() => expect(box.queryByText("Hello")).toBeNull());
    expect(box.getByText("—")).toBeTruthy();
    cleanup();

    panel(stub([field("notes", { label: "Notes", value: "old" })]), false);
    const viewer = within(await region());
    expect(await viewer.findByText("old")).toBeTruthy();
    expect(viewer.queryByRole("button", { name: /edit/i })).toBeNull();
    expect(viewer.queryByRole("button", { name: /clear/i })).toBeNull();
  });

  it("CUS-17 blank save and server refusals", async () => {
    const api = stub([field("notes", { label: "Notes", value: "Hello" })]);
    panel(api);
    const box = within(await region());
    fireEvent.click(await box.findByRole("button", { name: "Edit Notes" }));
    const input = box.getByLabelText("Notes") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(box.getByRole("button", { name: "Save" }));
    expect(await box.findByText("Enter a value or use Clear.")).toBeTruthy();
    expect(api.setValue).not.toHaveBeenCalled();

    const refusals = [
      "Check the fields and try again.",
      "Your role can't change fields.",
      "mycrm is unavailable right now. Please try again shortly.",
    ];
    for (const [i, message] of refusals.entries()) {
      vi.mocked(api.setValue).mockResolvedValueOnce({ kind: "error", message });
      fireEvent.change(box.getByLabelText("Notes"), { target: { value: "x" } });
      fireEvent.click(box.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(api.setValue).toHaveBeenCalledTimes(i + 1));
      expect((await box.findByRole("alert")).textContent).toContain(message);
      expect((box.getByLabelText("Notes") as HTMLInputElement).value).toBe("x");
      expect(box.getByText("Hello")).toBeTruthy();
    }
  });

  it("CUS-19 markup is shown literally and a failed re-read shows no value", async () => {
    const hostile = "<img src=x onerror=alert(1)>";
    const ok = panel(stub([field("tier", { label: "<b>Tier</b>", value: hostile })]));
    const box = await region();
    expect(box.textContent).toContain(hostile);
    expect(box.textContent).toContain("<b>Tier</b>");
    expect(ok.container.querySelector("img")).toBeNull();
    expect(ok.container.querySelector("b")).toBeNull();
    cleanup();

    const failing = stub("fail");
    panel(failing);
    const failed = within(await region());
    expect(await failed.findByRole("alert")).toBeTruthy();
    fireEvent.click(failed.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(failing.getValues).toHaveBeenCalledTimes(2));
    expect(await failed.findByRole("alert")).toBeTruthy();
    expect(failed.queryByText(hostile)).toBeNull();
    expect(failed.queryByText("—")).toBeNull();
    expect(failed.queryByRole("button", { name: /edit/i })).toBeNull();
  });
});

describe("record pages with custom fields", () => {
  const ID_CONTACT = "11111111-1111-4111-8111-111111111111";
  const ID_COMPANY = "22222222-2222-4222-8222-222222222222";
  const ID_DEAL = "33333333-3333-4333-8333-333333333333";

  const company: CompanyView = { id: ID_COMPANY, name: "Acme Corp", domain: null, createdAt: STAMP, updatedAt: STAMP };
  const contact: ContactView = {
    id: ID_CONTACT,
    companyId: null,
    firstName: "Ana",
    lastName: "Lee",
    email: null,
    phone: null,
    title: null,
    createdAt: STAMP,
    updatedAt: STAMP,
  };
  const deal: DealView = { id: ID_DEAL, name: "Big renewal", stageId: null, companyId: null, contactId: null, amount: null, createdAt: STAMP, updatedAt: STAMP };

  const me = (role: WorkspaceRole): MeResponse => ({
    user: { id: "u1", email: "ana@acme.test", displayName: null },
    workspace: { id: "w1", name: "Acme" },
    role,
  });
  const apiAs = (role: WorkspaceRole): ApiClient => ({
    me: vi.fn(async () => ({ kind: "ok" as const, me: me(role) })),
    signOut: vi.fn(async () => true),
    auditEvents: vi.fn(async () => ({ kind: "error" as const })),
  });
  const page = { items: [], next: null };
  const records = {
    getContact: vi.fn(async () => ({ kind: "ok" as const, value: contact })),
    getCompany: vi.fn(async () => ({ kind: "ok" as const, value: company })),
    getDeal: vi.fn(async () => ({ kind: "ok" as const, value: deal })),
    listCompanies: vi.fn(async () => ({ kind: "ok" as const, value: page })),
    listContacts: vi.fn(async () => ({ kind: "ok" as const, value: page })),
    listPipelineStages: vi.fn(async () => ({ kind: "ok" as const, value: page })),
  } as unknown as RecordsApi;

  const perObject = (): CustomisationApi =>
    stub([], {
      getValues: vi.fn(async (object: CustomFieldObject) => {
        if (object === "contacts") {
          return { kind: "ok" as const, value: [field("seats", { label: "Seats", type: "number", value: "12" }), field("plan", { label: "Plan" })] };
        }
        if (object === "companies") return { kind: "ok" as const, value: [] };
        return { kind: "error" as const, message: "mycrm is unavailable right now. Please try again shortly." };
      }),
    });

  beforeEach(() => {
    vi.stubGlobal("fetch", async () => Promise.reject(new Error("offline")));
  });
  afterEach(() => vi.unstubAllGlobals());

  const open = (path: string, role: WorkspaceRole) => {
    window.history.replaceState(null, "", path);
    render(<Root api={apiAs(role)} records={records} customisation={perObject()} navigate={vi.fn()} />);
  };

  it("CUS-15 values, empty, link and failed read on the three pages", async () => {
    open(`/contacts/${ID_CONTACT}`, "member");
    const contactBox = within(await region());
    expect(await contactBox.findByText("Seats")).toBeTruthy();
    expect(contactBox.getByText("12")).toBeTruthy();
    expect(contactBox.getByText("Plan")).toBeTruthy();
    expect(contactBox.getByText("—")).toBeTruthy();
    cleanup();

    open(`/companies/${ID_COMPANY}`, "member");
    expect(await screen.findByRole("heading", { name: "Acme Corp" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull());
    expect(screen.queryByRole("region", { name: "Custom fields" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Add fields" })).toBeNull();
    cleanup();

    open(`/companies/${ID_COMPANY}`, "admin");
    const link = await screen.findByRole("link", { name: "Add fields" });
    expect(link.getAttribute("href")).toBe("/settings/fields");
    cleanup();

    open(`/deals/${ID_DEAL}`, "member");
    expect(await screen.findByRole("heading", { name: "Big renewal" })).toBeTruthy();
    const dealBox = within(await region());
    expect((await dealBox.findByRole("alert")).textContent).toContain("mycrm is unavailable");
    expect(dealBox.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Big renewal" })).toBeTruthy();
  });
});
