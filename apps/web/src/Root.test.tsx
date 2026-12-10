import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeResponse } from "@mycrm/shared";
import type { ApiClient, MeResult, ProposalsApi, RecordsApi } from "./api";
import { Root } from "./Root";

const acme: MeResponse = {
  user: { id: "u1", email: "ana@acme.test", displayName: null },
  workspace: { id: "w1", name: "Acme" },
  role: "viewer",
};

function fakeApi(over: Partial<ApiClient> = {}): ApiClient {
  return {
    me: vi.fn(async (): Promise<MeResult> => ({ kind: "ok", me: acme })),
    signOut: vi.fn(async () => true),
    auditEvents: vi.fn(async () => ({ kind: "error" as const })),
    ...over,
  };
}

function at(path: string) {
  window.history.replaceState(null, "", path);
}

beforeEach(() => {
  vi.stubGlobal("fetch", async () => ({ ok: true }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Root", () => {
  it("WSP-30 an unauthenticated visit to / goes to /sign-in", async () => {
    at("/");
    const navigate = vi.fn();
    const api = fakeApi({ me: async () => ({ kind: "unauthenticated" }) });
    render(<Root api={api} navigate={navigate} />);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/sign-in"));
    expect(screen.queryByText("Acme")).toBeNull();
    expect(screen.queryByRole("banner")).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
  });

  it("WSP-31 the sign-in page links to /api/auth/google/start", () => {
    at("/sign-in");
    render(<Root api={fakeApi()} navigate={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "mycrm" })).toBeTruthy();
    const link = screen.getByRole("link", { name: "Sign in with Google" });
    expect(link.getAttribute("href")).toBe("/api/auth/google/start");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("WSP-32 the sign-in page shows a message for a known error code and a generic one for an unknown code", () => {
    at("/sign-in?error=email_unverified");
    const first = render(<Root api={fakeApi()} navigate={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toBe("Your Google email address is not verified.");
    first.unmount();

    at("/sign-in?error=" + encodeURIComponent("<b>x</b>"));
    const second = render(<Root api={fakeApi()} navigate={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toBe("Sign-in failed. Please try again.");
    expect(second.container.textContent).not.toContain("<b>x</b>");
  });

  it("WSP-33 a signed-in user sees the workspace name, their name and role in the header", async () => {
    at("/");
    const brief = {
      get: vi.fn(async () => ({
        kind: "ok" as const,
        value: { generatedAt: "2026-12-09T08:00:00.000Z", truncated: false, tasks: [], atRisk: [] },
      })),
    };
    render(<Root api={fakeApi()} brief={brief} navigate={vi.fn()} />);
    const header = await screen.findByRole("banner");
    expect(header.textContent).toContain("Acme");
    expect(header.textContent).toContain("ana@acme.test");
    expect(header.textContent).toContain("Viewer");
    expect(await screen.findByRole("heading", { name: "Today" })).toBeTruthy();
    expect(screen.queryByText("Welcome to Acme")).toBeNull();
  });

  it("WSP-34 sign-out posts to /api/auth/sign-out and goes to /sign-in", async () => {
    at("/");
    const navigate = vi.fn();
    const api = fakeApi();
    render(<Root api={api} navigate={navigate} />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/sign-in"));
    expect(api.signOut).toHaveBeenCalledTimes(1);
  });

  it("WSP-35 a failed sign-out shows an error and stays signed in", async () => {
    at("/");
    const navigate = vi.fn();
    const api = fakeApi({ signOut: vi.fn(async () => false) });
    const brief = {
      get: vi.fn(async () => ({
        kind: "ok" as const,
        value: { generatedAt: "2026-12-09T08:00:00.000Z", truncated: false, tasks: [], atRisk: [] },
      })),
    };
    render(<Root api={api} brief={brief} navigate={navigate} />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Sign-out failed. Please try again.");
    expect(screen.getByRole("banner")).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("WSP-36 when /api/me fails the shell shows a retry message and no workspace content", async () => {
    at("/");
    const me = vi
      .fn<ApiClient["me"]>()
      .mockResolvedValueOnce({ kind: "error" })
      .mockResolvedValueOnce({ kind: "ok", me: acme });
    render(<Root api={fakeApi({ me })} navigate={vi.fn()} />);
    expect(await screen.findByText("We can't reach mycrm right now.")).toBeTruthy();
    expect(screen.queryByRole("banner")).toBeNull();
    expect(screen.queryByText("Acme")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    const header = await screen.findByRole("banner");
    expect(header.textContent).toContain("Acme");
    expect(me).toHaveBeenCalledTimes(2);
  });

  it("WSP-37 the shell shows only a loading state until /api/me answers", () => {
    at("/");
    const api = fakeApi({ me: () => new Promise<MeResult>(() => undefined) });
    render(<Root api={api} navigate={vi.fn()} />);
    expect(screen.getByText("Loading…")).toBeTruthy();
    expect(screen.queryByRole("banner")).toBeNull();
    expect(screen.queryByText("Acme")).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
  });

  it("WSP-38 an unknown path shows a not-found page with a link home", () => {
    at("/nowhere");
    const api = fakeApi();
    render(<Root api={api} navigate={vi.fn()} />);
    expect(screen.getByText("Page not found")).toBeTruthy();
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe("/");
    expect(api.me).not.toHaveBeenCalled();
  });
});

const REC_ID = "11111111-1111-4111-8111-111111111111";
const REC_STAMP = "2026-12-01T00:00:00.000Z";

const REC_DEAL = {
  id: REC_ID,
  name: "Expansion",
  stageId: null,
  companyId: null,
  contactId: null,
  amount: "1200.50",
  createdAt: REC_STAMP,
  updatedAt: REC_STAMP,
};
const REC_TASK = {
  id: REC_ID,
  title: "Call back",
  dealId: REC_ID,
  contactId: null,
  companyId: null,
  dueAt: null,
  completedAt: null,
  createdAt: REC_STAMP,
  updatedAt: REC_STAMP,
};

function fakeRecords(): RecordsApi {
  const contact = {
    id: REC_ID,
    companyId: null,
    firstName: "Ana",
    lastName: "Lee",
    email: "ana@acme.test",
    phone: null,
    title: null,
    createdAt: REC_STAMP,
    updatedAt: REC_STAMP,
  };
  const company = { id: REC_ID, name: "Globex", domain: null, createdAt: REC_STAMP, updatedAt: REC_STAMP };
  return {
    listContacts: vi.fn(async () => ({ kind: "ok" as const, value: { items: [contact], next: null } })),
    getContact: vi.fn(async () => ({ kind: "ok" as const, value: contact })),
    createContact: vi.fn(async () => ({ kind: "ok" as const, value: contact })),
    updateContact: vi.fn(async () => ({ kind: "ok" as const, value: contact })),
    listCompanies: vi.fn(async () => ({ kind: "ok" as const, value: { items: [company], next: null } })),
    getCompany: vi.fn(async () => ({ kind: "ok" as const, value: company })),
    createCompany: vi.fn(async () => ({ kind: "ok" as const, value: company })),
    updateCompany: vi.fn(async () => ({ kind: "ok" as const, value: company })),
    listPipelineStages: vi.fn(async () => ({ kind: "ok" as const, value: { items: [], next: null } })),
    listDeals: vi.fn(async () => ({ kind: "ok" as const, value: { items: [REC_DEAL], next: null } })),
    getDeal: vi.fn(async () => ({ kind: "ok" as const, value: REC_DEAL })),
    createDeal: vi.fn(async () => ({ kind: "ok" as const, value: REC_DEAL })),
    updateDeal: vi.fn(async () => ({ kind: "ok" as const, value: REC_DEAL })),
    moveDeal: vi.fn(async () => ({ kind: "ok" as const, value: REC_DEAL })),
    listTasks: vi.fn(async () => ({ kind: "ok" as const, value: { items: [REC_TASK], next: null } })),
    getTask: vi.fn(async () => ({ kind: "ok" as const, value: REC_TASK })),
    createTask: vi.fn(async () => ({ kind: "ok" as const, value: REC_TASK })),
    updateTask: vi.fn(async () => ({ kind: "ok" as const, value: REC_TASK })),
  };
}

describe("Root deals and tasks routes", () => {
  it("REC-35 the header links and routes reach the deals and tasks pages", async () => {
    const member = { ...acme, role: "member" as const };
    const memberApi = () => fakeApi({ me: async () => ({ kind: "ok", me: member }) });
    at("/");
    render(<Root api={memberApi()} records={fakeRecords()} navigate={vi.fn()} />);
    const header = await screen.findByRole("banner");
    expect(within(header).getByRole("link", { name: "Deals" }).getAttribute("href")).toBe("/deals");
    expect(within(header).getByRole("link", { name: "Tasks" }).getAttribute("href")).toBe("/tasks");
    cleanup();

    at("/deals");
    render(<Root api={memberApi()} records={fakeRecords()} navigate={vi.fn()} />);
    expect(await screen.findByText("Expansion")).toBeTruthy();
    expect(screen.getByRole("banner")).toBeTruthy();
    cleanup();

    at("/tasks");
    render(<Root api={memberApi()} records={fakeRecords()} navigate={vi.fn()} />);
    expect(await screen.findByText("Call back")).toBeTruthy();
    expect(screen.getByRole("banner")).toBeTruthy();
  });

  it("REC-35 a viewer reads but sees no create, edit or done controls", async () => {
    const viewerApi = () => fakeApi();
    at("/deals");
    render(<Root api={viewerApi()} records={fakeRecords()} navigate={vi.fn()} />);
    expect(await screen.findByText("Expansion")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^new/i })).toBeNull();
    expect(within(screen.getByRole("banner")).getByRole("link", { name: "Deals" })).toBeTruthy();
    cleanup();

    at(`/deals/${REC_ID}`);
    render(<Root api={viewerApi()} records={fakeRecords()} navigate={vi.fn()} />);
    expect(await screen.findByText("Expansion")).toBeTruthy();
    expect(screen.getByText("1200.50")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /edit/i })).toBeNull();
    cleanup();

    at("/tasks");
    const viewerRecords = fakeRecords();
    viewerRecords.listTasks = vi.fn(async () => ({
      kind: "ok" as const,
      value: {
        items: [REC_TASK, { ...REC_TASK, id: "22222222-2222-4222-8222-222222222222", title: "Send quote", completedAt: REC_STAMP }],
        next: null,
      },
    }));
    render(<Root api={viewerApi()} records={viewerRecords} navigate={vi.fn()} />);
    expect(await screen.findByText("Call back")).toBeTruthy();
    const doneCell = (title: string) => within(screen.getByText(title).closest("tr") as HTMLElement).queryByText("Done");
    expect(doneCell("Send quote")).toBeTruthy();
    expect(doneCell("Call back")).toBeNull();
    expect(screen.queryByRole("link", { name: /^new/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /edit/i })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /done|reopen|complete/i })).toBeNull();
  });
});

describe("Root records routes", () => {
  it("REC-14 the header links and routes reach the records pages", async () => {
    const member = { ...acme, role: "member" as const };
    const memberApi = () => fakeApi({ me: async () => ({ kind: "ok", me: member }) });
    at("/");
    render(<Root api={memberApi()} records={fakeRecords()} navigate={vi.fn()} />);
    const header = await screen.findByRole("banner");
    expect(within(header).getByRole("link", { name: "Contacts" }).getAttribute("href")).toBe("/contacts");
    expect(within(header).getByRole("link", { name: "Companies" }).getAttribute("href")).toBe("/companies");
    cleanup();

    at("/contacts");
    render(<Root api={memberApi()} records={fakeRecords()} navigate={vi.fn()} />);
    expect(await screen.findByText("Ana Lee")).toBeTruthy();
    expect(screen.getByRole("banner")).toBeTruthy();
    cleanup();

    at("/companies");
    render(<Root api={memberApi()} records={fakeRecords()} navigate={vi.fn()} />);
    expect(await screen.findByText("Globex")).toBeTruthy();
    expect(screen.getByRole("banner")).toBeTruthy();
  });

  it("REC-14 a viewer reads but sees no create or edit controls", async () => {
    const viewerApi = () => fakeApi();
    at("/contacts");
    render(<Root api={viewerApi()} records={fakeRecords()} navigate={vi.fn()} />);
    expect(await screen.findByText("Ana Lee")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^new/i })).toBeNull();
    expect(within(screen.getByRole("banner")).getByRole("link", { name: "Contacts" })).toBeTruthy();
    cleanup();

    at(`/contacts/${REC_ID}`);
    render(<Root api={viewerApi()} records={fakeRecords()} navigate={vi.fn()} />);
    expect(await screen.findByText("Ana Lee")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /edit/i })).toBeNull();
    cleanup();

    at("/contacts/new");
    render(<Root api={viewerApi()} records={fakeRecords()} navigate={vi.fn()} />);
    await screen.findByRole("banner");
    expect(screen.queryByLabelText(/first name/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /save|create/i })).toBeNull();
  });
});

describe("Root pipeline interview route", () => {
  const QUESTIONS = ["q1", "q2", "q3", "q4", "q5"].map((id, i) => ({ id, text: `Question number ${i + 1}?` }));
  const savedStage = (name: string, position: number) => ({
    id: `55555555-5555-4555-8555-55555555555${position}`,
    name,
    position,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  });

  it("ONB-47 an admin answers, edits the proposal and saves", async () => {
    const apply = vi.fn(async (names: string[]) => ({ kind: "ok" as const, value: names.map((n, i) => savedStage(n, i)) }));
    const onboarding = {
      questions: vi.fn(async () => ({ kind: "ok" as const, value: QUESTIONS })),
      propose: vi.fn(async () => ({ kind: "ok" as const, value: ["Lead", "Demo", "Won"] })),
      apply,
    };
    const as = (role: "admin" | "member") => fakeApi({ me: async () => ({ kind: "ok", me: { ...acme, role } }) });

    at("/setup/pipeline");
    render(<Root api={as("admin")} onboarding={onboarding} navigate={vi.fn()} />);
    const header = await screen.findByRole("banner");
    expect(within(header).getByRole("link", { name: "Pipeline setup" }).getAttribute("href")).toBe("/setup/pipeline");

    fireEvent.change(await screen.findByLabelText(QUESTIONS.map((q) => q.text)[0] as string), { target: { value: "We quote then install" } });
    fireEvent.click(screen.getByRole("button", { name: "Suggest stages" }));
    await waitFor(() => expect(screen.getAllByLabelText("Stage name")).toHaveLength(3));

    const names = () => (screen.getAllByLabelText("Stage name") as HTMLInputElement[]).map((i) => i.value);
    expect(names()).toEqual(["Lead", "Demo", "Won"]);
    fireEvent.change(screen.getAllByLabelText("Stage name")[1] as HTMLElement, { target: { value: "Trial" } });
    fireEvent.click(screen.getByRole("button", { name: "Add stage" }));
    const inputs = screen.getAllByLabelText("Stage name");
    fireEvent.change(inputs[inputs.length - 1] as HTMLElement, { target: { value: "Lost" } });
    fireEvent.click(screen.getByRole("button", { name: "Save stages" }));

    await waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
    expect(apply).toHaveBeenCalledWith(["Lead", "Trial", "Won", "Lost"]);
    for (const n of ["Lead", "Trial", "Won", "Lost"]) expect(await screen.findByText(n)).toBeTruthy();
    cleanup();

    at("/setup/pipeline");
    render(<Root api={as("member")} onboarding={onboarding} navigate={vi.fn()} />);
    const memberHeader = await screen.findByRole("banner");
    expect(within(memberHeader).queryByRole("link", { name: "Pipeline setup" })).toBeNull();
    expect(screen.getByText(/admins?[- ]only/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Suggest stages" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save stages" })).toBeNull();
    expect(screen.queryByLabelText(QUESTIONS.map((q) => q.text)[0] as string)).toBeNull();
  });
});

describe("Root ask route", () => {
  it("ASK-18 route and header link", async () => {
    const ask = { ask: vi.fn(async () => ({ kind: "unavailable" as const })) };
    for (const role of ["admin", "member", "viewer"] as const) {
      at("/ask");
      const me: MeResponse = { ...acme, role };
      render(<Root api={fakeApi({ me: async () => ({ kind: "ok", me }) })} ask={ask} navigate={vi.fn()} />);
      const header = await screen.findByRole("banner");
      expect(within(header).getByRole("link", { name: "Ask" }).getAttribute("href")).toBe("/ask");
      expect(await screen.findByRole("textbox")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Ask" })).toBeTruthy();
      cleanup();
    }

    at("/ask");
    const navigate = vi.fn();
    render(<Root api={fakeApi({ me: async () => ({ kind: "unauthenticated" }) })} ask={ask} navigate={navigate} />);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/sign-in"));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(ask.ask).not.toHaveBeenCalled();
  });
});

describe("Root merge suggestions route", () => {
  it("ENT-55 the route and header link reach the page", async () => {
    const member = { ...acme, role: "member" as const };
    const dup = (id: string, firstName: string) => ({
      id,
      companyId: null,
      firstName,
      lastName: "Lopez",
      email: null,
      phone: null,
      title: null,
      createdAt: REC_STAMP,
      updatedAt: REC_STAMP,
    });
    const suggestions = {
      list: vi.fn(async () => ({
        kind: "ok" as const,
        value: {
          suggestions: [{ id: REC_ID, score: 95, reason: "same_email", status: "pending", keep: dup("k1", "Ana"), drop: dup("d1", "Anita"), createdAt: REC_STAMP }],
          next: null,
        },
      })),
      scan: vi.fn(),
      accept: vi.fn(),
      reject: vi.fn(),
    };
    at("/merge-suggestions");
    render(
      <Root api={fakeApi({ me: async () => ({ kind: "ok", me: member }) })} mergeSuggestions={suggestions} navigate={vi.fn()} />,
    );
    expect(await screen.findByRole("button", { name: "Merge into Ana Lopez" })).toBeTruthy();
    const header = screen.getByRole("banner");
    expect(within(header).getByRole("link", { name: "Merge suggestions" }).getAttribute("href")).toBe("/merge-suggestions");
    expect(suggestions.list).toHaveBeenCalled();
  });
});

describe("Root pipeline route", () => {
  it("REC-43 the header links to the pipeline board", async () => {
    const member = { ...acme, role: "member" as const };
    for (const me of [member, acme]) {
      at("/");
      render(<Root api={fakeApi({ me: async () => ({ kind: "ok", me }) })} records={fakeRecords()} navigate={vi.fn()} />);
      const header = await screen.findByRole("banner");
      expect(within(header).getByRole("link", { name: "Pipeline" }).getAttribute("href")).toBe("/pipeline");
      cleanup();

      at("/pipeline");
      render(<Root api={fakeApi({ me: async () => ({ kind: "ok", me }) })} records={fakeRecords()} navigate={vi.fn()} />);
      expect(await screen.findByRole("heading", { name: "No stage" })).toBeTruthy();
      expect(screen.getByText("Expansion")).toBeTruthy();
      cleanup();
    }
  });

  it("ONB-55 route and header link", async () => {
    const connections = {
      list: vi.fn(async () => ({ kind: "ok" as const, value: [] })),
      impact: vi.fn(),
      disconnect: vi.fn(),
    };
    for (const role of ["viewer", "admin"] as const) {
      at("/settings/connections");
      const me: MeResponse = { ...acme, role };
      render(<Root api={fakeApi({ me: async () => ({ kind: "ok", me }) })} connections={connections} navigate={vi.fn()} />);
      expect(await screen.findByRole("heading", { name: "Connections" })).toBeTruthy();
      const header = screen.getByRole("banner");
      expect(within(header).getByRole("link", { name: "Connections" }).getAttribute("href")).toBe("/settings/connections");
      cleanup();
    }
  });

  it("DEC-17 the route renders the autonomy page", async () => {
    at("/settings/autonomy");
    const me: MeResponse = { ...acme, role: "member" };
    const autonomy = {
      list: vi.fn(async () => ({
        kind: "ok" as const,
        settings: [{ actionClass: "merge" as const, level: "suggest" as const, source: "default" as const }],
      })),
      update: vi.fn(),
    };
    render(<Root api={fakeApi({ me: async () => ({ kind: "ok", me }) })} autonomy={autonomy} navigate={vi.fn()} />);
    expect(await screen.findByRole("heading", { name: "Autonomy" })).toBeTruthy();
    expect(screen.getByRole("banner")).toBeTruthy();
    expect(await screen.findByText("Only admins can change autonomy levels.")).toBeTruthy();
    for (const radio of await screen.findAllByRole("radio")) expect((radio as HTMLInputElement).disabled).toBe(true);
    expect(autonomy.update).not.toHaveBeenCalled();
  });

  it("CUS-18 the route renders for an admin and refuses a member", async () => {
    const contactId = "11111111-1111-4111-8111-111111111111";
    const stamp = "2026-12-01T00:00:00.000Z";
    const customisation = {
      listFields: vi.fn(async () => ({
        kind: "ok" as const,
        value: [{ id: "f1", object: "contacts" as const, key: "tier", label: "Tier", type: "text" as const, choices: null, createdAt: stamp }],
      })),
      createField: vi.fn(),
      deleteField: vi.fn(),
      describeField: vi.fn(),
      getValues: vi.fn(async () => ({
        kind: "ok" as const,
        value: [{ id: "f2", object: "contacts" as const, key: "seats", label: "Seats", type: "number" as const, choices: null, createdAt: stamp, value: "12" }],
      })),
      setValue: vi.fn(),
    };
    const records = {
      getContact: vi.fn(async () => ({
        kind: "ok" as const,
        value: { id: contactId, companyId: null, firstName: "Ana", lastName: "Lee", email: null, phone: null, title: null, createdAt: stamp, updatedAt: stamp },
      })),
      listCompanies: vi.fn(async () => ({ kind: "ok" as const, value: { items: [], next: null } })),
    } as unknown as RecordsApi;
    const asRole = (role: MeResponse["role"]) => fakeApi({ me: async () => ({ kind: "ok", me: { ...acme, role } }) });

    at("/settings/fields");
    render(<Root api={asRole("admin")} customisation={customisation} navigate={vi.fn()} />);
    expect(await screen.findByText("tier")).toBeTruthy();
    expect(screen.getByRole("banner")).toBeTruthy();
    expect(customisation.listFields).toHaveBeenCalledWith("contacts");
    cleanup();

    const callsBefore = customisation.listFields.mock.calls.length;
    render(<Root api={asRole("member")} customisation={customisation} navigate={vi.fn()} />);
    expect(await screen.findByText("Only admins can manage fields.")).toBeTruthy();
    expect(customisation.listFields.mock.calls.length).toBe(callsBefore);
    cleanup();

    at(`/contacts/${contactId}`);
    render(<Root api={asRole("member")} records={records} customisation={customisation} navigate={vi.fn()} />);
    const box = within(await screen.findByRole("region", { name: "Custom fields" }));
    expect(await box.findByText("Seats")).toBeTruthy();
    expect(customisation.getValues).toHaveBeenCalledWith("contacts", contactId);
  });

  describe("decision inbox", () => {
    const row = (id: string) => ({
      id,
      actionClass: "merge" as const,
      summary: `Summary ${id}`,
      sourceType: "message" as const,
      sourceId: `src-${id}`,
      evidenceQuote: `Quote ${id}`,
      status: "pending" as const,
      createdAt: "2026-12-09T08:00:00.000Z",
      decidedBy: null,
      decidedAt: null,
      rejectReason: null,
      undoable: false,
      undoneBy: null,
      undoneAt: null,
    });
    const asMember = () => fakeApi({ me: async () => ({ kind: "ok", me: { ...acme, role: "member" as const } }) });

    it("DEC-48 the route renders the inbox", async () => {
      at("/inbox");
      const proposals: ProposalsApi = {
        list: vi.fn(async () => ({ kind: "ok" as const, rows: [row("x1")], next: null })),
        decide: vi.fn(async () => ({ kind: "error" as const })),
      };
      render(<Root api={asMember()} proposals={proposals} navigate={vi.fn()} />);
      expect(await screen.findByRole("banner")).toBeTruthy();
      expect(await screen.findByText("Summary x1")).toBeTruthy();
    });

    it("DEC-47 the count refreshes after a batch", async () => {
      at("/inbox");
      let headerCalls = 0;
      const list = vi.fn<ProposalsApi["list"]>(async (opts) => {
        if (opts?.limit === 100) {
          headerCalls += 1;
          return { kind: "ok", rows: headerCalls === 1 ? [row("y1"), row("y2")] : [], next: null };
        }
        return { kind: "ok", rows: [row("y1"), row("y2")], next: null };
      });
      const decide = vi.fn(async () => ({
        kind: "ok" as const,
        results: [
          { id: "y1", outcome: "done" },
          { id: "y2", outcome: "done" },
        ],
      }));
      render(<Root api={asMember()} proposals={{ list, decide }} navigate={vi.fn()} />);
      await screen.findByRole("link", { name: "Inbox (2)" });
      await screen.findByText("Summary y1");
      fireEvent.click(screen.getByRole("button", { name: "Select all shown" }));
      fireEvent.click(screen.getByRole("button", { name: "Approve selected" }));
      await waitFor(() => expect(headerCalls).toBe(2));
      expect(await screen.findByRole("link", { name: "Inbox" })).toBeTruthy();
      expect(screen.queryByRole("link", { name: /^Inbox \(/ })).toBeNull();
      expect(decide).toHaveBeenCalledWith("approve", ["y1", "y2"]);
    });
  });

  it("MTG-56 routes and links", async () => {
    const MEETING_ID = "33333333-3333-4333-8333-333333333333";
    const reply = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body });
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const path = String(input).split("?")[0] ?? "";
      if (path === "/api/transcripts") {
        return reply(200, {
          items: [
            {
              id: MEETING_ID,
              title: "Kickoff call",
              format: "vtt",
              skippedCount: 0,
              calendarEventId: null,
              dealId: null,
              uploadedBy: null,
              createdAt: "2026-12-01T10:00:00.000Z",
              matchedAttendees: [],
            },
          ],
          nextCursor: null,
        });
      }
      if (path === `/api/transcripts/${MEETING_ID}`) {
        return reply(200, {
          id: MEETING_ID,
          title: "Kickoff call",
          format: "vtt",
          skippedCount: 0,
          calendarEventId: null,
          dealId: null,
          uploadedBy: null,
          createdAt: "2026-12-01T10:00:00.000Z",
          matchedAttendees: [],
        });
      }
      if (path.endsWith("/segments")) return reply(200, { items: [], nextAfter: null });
      return reply(404, { error: "not_found" });
    });

    at("/meetings");
    render(<Root api={fakeApi()} records={fakeRecords()} navigate={vi.fn()} />);
    const row = await screen.findByText("Kickoff call");
    expect(row.closest("a")?.getAttribute("href")).toBe(`/meetings/${MEETING_ID}`);
    expect(within(screen.getByRole("banner")).getByRole("link", { name: "Meetings" }).getAttribute("href")).toBe("/meetings");
    cleanup();

    at(`/meetings/${MEETING_ID}`);
    render(<Root api={fakeApi()} records={fakeRecords()} navigate={vi.fn()} />);
    expect(await screen.findByRole("heading", { name: "Kickoff call" })).toBeTruthy();
    expect(screen.getByRole("banner")).toBeTruthy();
    cleanup();

    at(`/deals/${REC_ID}`);
    render(<Root api={fakeApi()} records={fakeRecords()} navigate={vi.fn()} />);
    expect(await screen.findByText("1200.50")).toBeTruthy();
    const hrefs = screen.getAllByRole("link", { name: "Meetings" }).map((a) => a.getAttribute("href"));
    expect(hrefs).toContain(`/meetings?dealId=${REC_ID}`);
  });
});
