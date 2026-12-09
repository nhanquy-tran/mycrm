import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompanyView, ContactView, DealView, MeResponse, TaskView, WorkspaceRole } from "@mycrm/shared";
import type { ApiClient, RecordsApi } from "./api";
import { Root } from "./Root";

const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";
const DEAL_ID = "55555555-5555-4555-8555-555555555555";
const COMPANY_ID = "99999999-9999-4999-8999-999999999999";
const CONTACT_ID = "88888888-8888-4888-8888-888888888888";
const STAMP = "2026-12-01T00:00:00.000Z";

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
const expansion: DealView = {
  id: DEAL_ID,
  name: "Expansion",
  stageId: null,
  companyId: null,
  contactId: null,
  amount: null,
  createdAt: STAMP,
  updatedAt: STAMP,
};

const task = (over: Partial<TaskView> = {}): TaskView => ({
  id: ID1,
  title: "Call back",
  dealId: DEAL_ID,
  contactId: null,
  companyId: null,
  dueAt: null,
  completedAt: null,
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
    listPipelineStages: page([]),
    listDeals: page([expansion]),
    getDeal: vi.fn(async () => ({ kind: "ok" as const, value: expansion })),
    createDeal: vi.fn(async () => ({ kind: "ok" as const, value: expansion })),
    updateDeal: vi.fn(async () => ({ kind: "ok" as const, value: expansion })),
    moveDeal: vi.fn(async () => ({ kind: "ok" as const, value: expansion })),
    listTasks: page<TaskView>([]),
    getTask: vi.fn(async () => ({ kind: "ok" as const, value: task() })),
    createTask: vi.fn(async () => ({ kind: "ok" as const, value: task() })),
    updateTask: vi.fn(async () => ({ kind: "ok" as const, value: task() })),
    ...over,
  };
}

const at = (path: string) => window.history.replaceState(null, "", path);

function open(path: string, rec: RecordsApi, role: WorkspaceRole = "member", navigate = vi.fn()) {
  at(path);
  render(<Root api={api(role)} records={rec} navigate={navigate} />);
  return navigate;
}

const rowOf = (text: string) => {
  const row = screen.getByText(text).closest("tr");
  if (!row) throw new Error(`no row for ${text}`);
  return row;
};
const doneBox = (text: string) => within(rowOf(text)).getByRole("checkbox", { name: /done/i }) as HTMLInputElement;

afterEach(cleanup);

describe("TasksPage", () => {
  it("REC-33 the tasks page lists tasks and shows empty cells for missing due times", async () => {
    const listTasks = vi.fn(async () => ({
      kind: "ok" as const,
      value: {
        items: [
          task({ id: ID1, title: "Call back", dealId: DEAL_ID, dueAt: "2026-12-24T09:30:00.000Z" }),
          task({ id: ID2, title: "Send invoice", dealId: null, companyId: COMPANY_ID, dueAt: null }),
        ],
        next: null,
      },
    }));
    open("/tasks", records({ listTasks }));

    expect(await screen.findByText("Call back")).toBeTruthy();
    expect(screen.getByText("Send invoice")).toBeTruthy();
    expect(within(rowOf("Call back")).getByText(/deal/i)).toBeTruthy();
    expect(within(rowOf("Send invoice")).getByText(/company/i)).toBeTruthy();
    const dueCells = rowOf("Send invoice").querySelectorAll("td");
    expect(Array.from(dueCells).some((td) => td.textContent === "")).toBe(true);
    expect(document.body.textContent).not.toContain("null");
    expect(document.body.textContent).not.toContain("Invalid Date");
  });

  it("REC-33 creating a task sends exactly one link and a rejected one keeps the inputs", async () => {
    const createTask = vi
      .fn<RecordsApi["createTask"]>()
      .mockResolvedValueOnce({ kind: "ok", value: task() })
      .mockResolvedValueOnce({ kind: "error", message: "That record is not in this workspace." });
    const fill = async () => {
      fireEvent.change(await screen.findByLabelText(/title/i), { target: { value: "Call back" } });
      await screen.findByRole("option", { name: "Expansion" });
      fireEvent.change(screen.getByLabelText(/kind/i), { target: { value: "deal" } });
      fireEvent.change(screen.getByLabelText(/target/i), { target: { value: DEAL_ID } });
      fireEvent.click(screen.getByRole("button", { name: /save|create/i }));
    };

    const navigate = open("/tasks/new", records({ createTask }));
    await fill();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/tasks"));
    const body = createTask.mock.calls[0]?.[0];
    expect(body).toMatchObject({ title: "Call back", dealId: DEAL_ID });
    expect(body).not.toHaveProperty("contactId");
    expect(body).not.toHaveProperty("companyId");

    cleanup();
    const navigate2 = open("/tasks/new", records({ createTask }));
    await fill();
    expect((await screen.findByRole("alert")).textContent).toContain("That record is not in this workspace.");
    expect((screen.getByLabelText(/title/i) as HTMLInputElement).value).toBe("Call back");
    expect((screen.getByLabelText(/target/i) as HTMLSelectElement).value).toBe(DEAL_ID);
    expect(navigate2).not.toHaveBeenCalled();
    expect(createTask).toHaveBeenCalledTimes(2);
  });

  it("REC-34 completing, reopening and moving a task", async () => {
    const updateTask = vi
      .fn<RecordsApi["updateTask"]>()
      .mockResolvedValueOnce({ kind: "ok", value: task({ completedAt: STAMP }) })
      .mockResolvedValueOnce({ kind: "error", message: "Could not update." });
    const rec = records({
      listTasks: vi.fn(async () => ({ kind: "ok" as const, value: { items: [task()], next: null } })),
      updateTask,
    });
    open("/tasks", rec);

    await screen.findByText("Call back");
    expect(doneBox("Call back").checked).toBe(false);
    fireEvent.click(doneBox("Call back"));
    await waitFor(() => expect(doneBox("Call back").checked).toBe(true));
    const first = updateTask.mock.calls[0];
    expect(first?.[0]).toBe(ID1);
    expect(Object.keys(first?.[1] ?? {})).toEqual(["completedAt"]);
    expect(typeof first?.[1].completedAt).toBe("string");

    fireEvent.click(doneBox("Call back"));
    expect((await screen.findByRole("alert")).textContent).toContain("Could not update.");
    expect(doneBox("Call back").checked).toBe(true);
    expect(updateTask.mock.calls[1]?.[1]).toEqual({ completedAt: null });

    cleanup();
    const titleEdit = vi.fn<RecordsApi["updateTask"]>(async () => ({ kind: "ok", value: task({ title: "Call Ana" }) }));
    const nav1 = open(`/tasks/${ID1}/edit`, records({ updateTask: titleEdit }));
    expect(await screen.findByDisplayValue("Call back")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/title/i), { target: { value: "Call Ana" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(nav1).toHaveBeenCalledWith("/tasks"));
    const titleBody = titleEdit.mock.calls[0]?.[1];
    expect(titleBody).toMatchObject({ title: "Call Ana" });
    for (const key of ["dealId", "contactId", "companyId"]) expect(titleBody).not.toHaveProperty(key);

    cleanup();
    const linkEdit = vi.fn<RecordsApi["updateTask"]>(async () => ({
      kind: "ok",
      value: task({ dealId: null, contactId: CONTACT_ID }),
    }));
    const nav2 = open(`/tasks/${ID1}/edit`, records({ updateTask: linkEdit }));
    await screen.findByDisplayValue("Call back");
    await screen.findByRole("option", { name: "Ana Lee" });
    fireEvent.change(screen.getByLabelText(/kind/i), { target: { value: "contact" } });
    fireEvent.change(screen.getByLabelText(/target/i), { target: { value: CONTACT_ID } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(nav2).toHaveBeenCalledWith("/tasks"));
    const linkBody = linkEdit.mock.calls[0]?.[1];
    expect(linkBody).toMatchObject({ contactId: CONTACT_ID });
    expect(linkBody).not.toHaveProperty("dealId");
    expect(linkBody).not.toHaveProperty("companyId");
  });
});
