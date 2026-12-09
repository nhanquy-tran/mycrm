import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContactView, DealView, MeResponse, PipelineStageView, SavedViewView, WorkspaceRole } from "@mycrm/shared";
import type { ApiClient, ViewsApi } from "./api";
import { Root } from "./Root";

const STAGE_ID = "44444444-4444-4444-8444-444444444444";
const STAMP = "2026-12-01T00:00:00.000Z";

const stage: PipelineStageView = { id: STAGE_ID, name: "Proposal", position: 1, createdAt: STAMP, updatedAt: STAMP };
const deal = (id: string, name: string): DealView => ({
  id,
  name,
  stageId: STAGE_ID,
  companyId: null,
  contactId: null,
  amount: null,
  createdAt: STAMP,
  updatedAt: STAMP,
});
const ana: ContactView = {
  id: "88888888-8888-4888-8888-888888888888",
  companyId: null,
  firstName: "Ana",
  lastName: "Lee",
  email: null,
  phone: null,
  title: null,
  createdAt: STAMP,
  updatedAt: STAMP,
};
const savedView = (id: string, entity: SavedViewView["entity"], name: string, filters: SavedViewView["filters"]): SavedViewView => ({
  id,
  entity,
  name,
  filters,
  createdAt: STAMP,
  updatedAt: STAMP,
});
const hot = savedView("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "contacts", "Hot leads", { q: "ana" });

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

function views(over: Partial<ViewsApi> = {}): ViewsApi {
  return {
    queryTable: vi.fn(async (entity) => ({
      kind: "ok" as const,
      value: { items: entity === "contacts" ? [ana] : [deal("11111111-1111-4111-8111-111111111111", "Big renewal")], next: null },
    })),
    listViews: vi.fn(async () => ({ kind: "ok" as const, value: { items: [hot], next: null } })),
    createView: vi.fn(async (input) => ({
      kind: "ok" as const,
      value: savedView("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", input.entity, input.name, input.filters),
    })),
    deleteView: vi.fn(async () => ({ kind: "ok" as const, value: null })),
    listPipelineStages: vi.fn(async () => ({ kind: "ok" as const, value: { items: [stage], next: null } })),
    ...over,
  };
}

function open(role: WorkspaceRole, v: ViewsApi) {
  window.history.replaceState(null, "", "/views");
  render(<Root api={api(role)} views={v} navigate={vi.fn()} />);
}

afterEach(cleanup);

describe("ViewsPage", () => {
  it("REC-54 a member filters, saves and applies a view", async () => {
    const v = views();
    open("member", v);

    expect((await screen.findByRole("link", { name: "Views" })).getAttribute("href")).toBe("/views");
    expect(await screen.findByText("Hot leads")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Entity"), { target: { value: "deals" } });
    await waitFor(() => expect(v.queryTable).toHaveBeenCalledWith("deals", expect.anything(), undefined));
    expect(await screen.findByRole("option", { name: "Proposal" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Stage"), { target: { value: STAGE_ID } });
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "big" } });
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    await waitFor(() => expect(v.queryTable).toHaveBeenLastCalledWith("deals", { stageId: STAGE_ID, q: "big" }, undefined));
    expect(await screen.findByText("Big renewal")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("View name"), { target: { value: "Open big" } });
    fireEvent.click(screen.getByRole("button", { name: "Save view" }));
    await waitFor(() =>
      expect(v.createView).toHaveBeenCalledWith({ entity: "deals", name: "Open big", filters: { stageId: STAGE_ID, q: "big" } }),
    );
    expect(await screen.findByText("Open big")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Apply Hot leads" }));
    await waitFor(() => expect(v.queryTable).toHaveBeenLastCalledWith("contacts", { q: "ana" }, undefined));
    expect(await screen.findByText("Ana Lee")).toBeTruthy();
    expect((screen.getByLabelText("Entity") as HTMLSelectElement).value).toBe("contacts");
    expect((screen.getByLabelText("Search") as HTMLInputElement).value).toBe("ana");

    fireEvent.click(screen.getByRole("button", { name: "Delete Open big" }));
    await waitFor(() => expect(screen.queryByText("Open big")).toBeNull());
    expect(v.deleteView).toHaveBeenCalledWith("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
  });

  it("REC-54 viewers see no save controls and failures keep the table", async () => {
    open("viewer", views());
    expect(await screen.findByText("Ana Lee")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    await waitFor(() => expect(screen.getByText("Ana Lee")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Save view" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
    cleanup();

    const queryTable = vi
      .fn<ViewsApi["queryTable"]>()
      .mockResolvedValueOnce({ kind: "ok", value: { items: [ana], next: null } })
      .mockResolvedValueOnce({ kind: "error", message: "Check the fields and try again." });
    const createView = vi.fn<ViewsApi["createView"]>(async () => ({ kind: "error", message: "A view with this name already exists." }));
    open("member", views({ queryTable, createView }));
    expect(await screen.findByText("Ana Lee")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "zed" } });
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Check the fields and try again.");
    expect(screen.getByText("Ana Lee")).toBeTruthy();
    expect((screen.getByLabelText("Search") as HTMLInputElement).value).toBe("zed");

    fireEvent.change(screen.getByLabelText("View name"), { target: { value: "Hot leads" } });
    fireEvent.click(screen.getByRole("button", { name: "Save view" }));
    await waitFor(() => expect(createView).toHaveBeenCalled());
    expect((await screen.findByRole("alert")).textContent).toContain("already exists");
    expect((screen.getByLabelText("View name") as HTMLInputElement).value).toBe("Hot leads");
  });
});
