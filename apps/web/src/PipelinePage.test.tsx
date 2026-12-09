import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompanyView, DealView, MeResponse, PipelineStageView, WorkspaceRole } from "@mycrm/shared";
import type { ApiClient, RecordsApi } from "./api";
import { Root } from "./Root";

const NEW_ID = "44444444-4444-4444-8444-444444444441";
const WON_ID = "44444444-4444-4444-8444-444444444442";
const COMPANY_ID = "99999999-9999-4999-8999-999999999999";
const STAMP = "2026-12-01T00:00:00.000Z";
const did = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const stage = (id: string, name: string, position: number): PipelineStageView => ({
  id,
  name,
  position,
  createdAt: STAMP,
  updatedAt: STAMP,
});
const STAGES = [stage(NEW_ID, "New", 1), stage(WON_ID, "Won", 2)];
const acme: CompanyView = { id: COMPANY_ID, name: "Acme Corp", domain: null, createdAt: STAMP, updatedAt: STAMP };

const deal = (over: Partial<DealView> = {}): DealView => ({
  id: did(1),
  name: "Expansion",
  stageId: NEW_ID,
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

const api = (role: WorkspaceRole): ApiClient => ({
  me: vi.fn(async () => ({ kind: "ok" as const, me: meAs(role) })),
  signOut: vi.fn(async () => true),
  auditEvents: vi.fn(async () => ({ kind: "error" as const })),
});

function records(deals: DealView[], over: Partial<RecordsApi> = {}): RecordsApi {
  const page = <T,>(items: T[]) => vi.fn(async () => ({ kind: "ok" as const, value: { items, next: null } }));
  const unused = vi.fn(async () => ({ kind: "error" as const, message: "unused" }));
  return {
    listContacts: page([]),
    getContact: vi.fn(async () => ({ kind: "not_found" as const })),
    createContact: unused,
    updateContact: unused,
    listCompanies: page([acme]),
    getCompany: vi.fn(async () => ({ kind: "ok" as const, value: acme })),
    createCompany: unused,
    updateCompany: unused,
    listPipelineStages: page(STAGES),
    listDeals: page(deals),
    getDeal: vi.fn(async () => ({ kind: "not_found" as const })),
    createDeal: unused,
    updateDeal: unused,
    moveDeal: vi.fn(async (_id: string, stageId: string | null) => ({
      kind: "ok" as const,
      value: deal({ stageId }),
    })),
    listTasks: page([]),
    getTask: vi.fn(async () => ({ kind: "not_found" as const })),
    createTask: unused,
    updateTask: unused,
    ...over,
  };
}

function open(rec: RecordsApi, role: WorkspaceRole = "member") {
  window.history.replaceState(null, "", "/pipeline");
  render(<Root api={api(role)} records={rec} navigate={vi.fn()} />);
}

const COLUMN = "section, [role='region'], [role='group'], li";
const column = (name: string) => {
  const found = screen.getByRole("heading", { name }).closest(COLUMN);
  if (!found) throw new Error(`no column ${name}`);
  return found as HTMLElement;
};
const headingOrder = () =>
  screen
    .getAllByRole("heading")
    .map((h) => h.textContent ?? "")
    .filter((t) => ["New", "Won", "No stage"].includes(t));

async function chooseStage(label: string) {
  const select = (await screen.findByRole("combobox", { name: /move to/i })) as HTMLSelectElement;
  const option = within(select).getByRole("option", { name: label }) as HTMLOptionElement;
  fireEvent.change(select, { target: { value: option.value } });
  return select;
}

afterEach(cleanup);

describe("PipelinePage", () => {
  it("REC-40 the board groups deals into stage columns", async () => {
    const deals = [
      deal({ id: did(1), name: "Alpha" }),
      deal({ id: did(2), name: "Beta", stageId: WON_ID, amount: "1200.50", companyId: COMPANY_ID }),
      deal({ id: did(3), name: "Gamma", stageId: null }),
      deal({ id: did(4), name: "Delta", amount: null }),
    ];
    open(records(deals));

    await screen.findByText("Alpha");
    expect(headingOrder()).toEqual(["New", "Won", "No stage"]);
    expect(within(column("New")).getByText("Alpha")).toBeTruthy();
    expect(within(column("New")).getByText("Delta")).toBeTruthy();
    expect(within(column("Won")).getByText("Beta")).toBeTruthy();
    expect(within(column("No stage")).getByText("Gamma")).toBeTruthy();
    expect(screen.getAllByText("Alpha")).toHaveLength(1);
    expect(within(column("Won")).getByText(/1200\.50/)).toBeTruthy();
    expect(within(column("Won")).getByText(/Acme Corp/)).toBeTruthy();
    expect(within(column("New")).queryByText(/null/)).toBeNull();
    for (const d of deals) {
      expect(screen.getByRole("link", { name: new RegExp(d.name) }).getAttribute("href")).toBe(`/deals/${d.id}`);
    }
  });

  it("REC-40 a failed load shows an alert with Retry and load more keeps the cards", async () => {
    const hundred = Array.from({ length: 100 }, (_, i) => deal({ id: did(i + 1), name: `Deal ${String(i + 1).padStart(3, "0")}` }));
    const listDeals = vi
      .fn<RecordsApi["listDeals"]>()
      .mockResolvedValueOnce({ kind: "error", message: "down" })
      .mockResolvedValueOnce({ kind: "ok", value: { items: hundred, next: "c2" } })
      .mockResolvedValueOnce({ kind: "error", message: "down" });
    open(records([], { listDeals }));

    expect((await screen.findByRole("alert")).textContent).not.toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("Deal 001");
    expect(screen.getAllByRole("link", { name: /^Deal \d{3}/ })).toHaveLength(100);

    fireEvent.click(screen.getByRole("button", { name: /load more/i }));
    await screen.findByRole("alert");
    expect(screen.getAllByRole("link", { name: /^Deal \d{3}/ })).toHaveLength(100);
  });

  it("REC-41 moving a card sends only the stage and keeps it in the new column", async () => {
    let finish: (() => void) | undefined;
    const moveDeal = vi.fn(
      (_id: string, stageId: string | null) =>
        new Promise<Awaited<ReturnType<RecordsApi["moveDeal"]>>>((resolve) => {
          finish = () => resolve({ kind: "ok", value: deal({ stageId }) });
        }),
    );
    open(records([deal()], { moveDeal }));

    await screen.findByText("Expansion");
    await chooseStage("Won");
    await waitFor(() => expect(within(column("Won")).getByText("Expansion")).toBeTruthy());
    expect((within(column("Won")).getByRole("combobox", { name: /move to/i }) as HTMLSelectElement).disabled).toBe(true);
    expect(moveDeal).toHaveBeenCalledTimes(1);
    expect(moveDeal).toHaveBeenCalledWith(did(1), WON_ID);

    finish?.();
    await waitFor(() => expect((screen.getByRole("combobox", { name: /move to/i }) as HTMLSelectElement).disabled).toBe(false));
    expect(within(column("Won")).getByText("Expansion")).toBeTruthy();
    expect(within(column("New")).queryByText("Expansion")).toBeNull();
  });

  it("REC-41 moving a card to No stage sends a null stage", async () => {
    const rec = records([deal()]);
    open(rec);

    await screen.findByText("Expansion");
    await chooseStage("No stage");
    await waitFor(() => expect(within(column("No stage")).getByText("Expansion")).toBeTruthy());
    expect(rec.moveDeal).toHaveBeenCalledTimes(1);
    expect(rec.moveDeal).toHaveBeenCalledWith(did(1), null);
  });

  it("REC-41 a failed move puts the card back and shows an alert", async () => {
    for (const message of ["mycrm is unavailable right now.", "Check the fields and try again."]) {
      const moveDeal = vi.fn(async () => ({ kind: "error" as const, message }));
      open(records([deal()], { moveDeal }));

      await screen.findByText("Expansion");
      await chooseStage("Won");
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("Expansion");
      await waitFor(() => expect(within(column("New")).getByText("Expansion")).toBeTruthy());
      expect(within(column("Won")).queryByText("Expansion")).toBeNull();
      expect((screen.getByRole("combobox", { name: /move to/i }) as HTMLSelectElement).disabled).toBe(false);
      cleanup();
    }
  });

  it("REC-41 choosing the current stage sends nothing", async () => {
    const rec = records([deal()]);
    open(rec);

    await screen.findByText("Expansion");
    await chooseStage("New");
    expect(rec.moveDeal).not.toHaveBeenCalled();
    expect(within(column("New")).getByText("Expansion")).toBeTruthy();
  });

  it("REC-42 a viewer sees cards without move controls", async () => {
    open(records([deal()]), "viewer");

    await screen.findByText("Expansion");
    expect(within(column("New")).getByText("Expansion")).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});
