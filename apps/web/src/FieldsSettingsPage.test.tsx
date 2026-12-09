import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CustomFieldObject, FieldDefinition, MeResponse, WorkspaceRole } from "@mycrm/shared";
import type { CustomisationApi } from "./customisationApi";
import { FieldsSettingsPage } from "./FieldsSettingsPage";
import { WorkspaceHeader } from "./WorkspaceHeader";

const STAMP = "2026-12-01T00:00:00.000Z";

const def = (over: Partial<FieldDefinition> & { key: string }): FieldDefinition => ({
  id: `id-${over.key}`,
  object: "contacts",
  label: over.key,
  type: "text",
  choices: null,
  createdAt: STAMP,
  ...over,
});

type Store = Record<CustomFieldObject, FieldDefinition[]>;

function stub(initial: Partial<Store> = {}, over: Partial<CustomisationApi> = {}) {
  const store: Store = { contacts: [], companies: [], deals: [], ...initial };
  const api: CustomisationApi = {
    listFields: vi.fn(async (object: CustomFieldObject) => ({ kind: "ok" as const, value: [...store[object]] })),
    createField: vi.fn(async (input: Parameters<CustomisationApi["createField"]>[0]) => {
      const created = def({ key: input.key, label: input.label, type: input.type, choices: input.choices ?? null, object: input.object });
      store[input.object].push(created);
      return { kind: "ok" as const, value: created };
    }),
    deleteField: vi.fn(async (id: string) => {
      for (const list of Object.values(store)) {
        const i = list.findIndex((f) => f.id === id);
        if (i >= 0) list.splice(i, 1);
      }
      return { kind: "ok" as const, value: null };
    }),
    getValues: vi.fn(async () => ({ kind: "ok" as const, value: [] })),
    setValue: vi.fn(async () => ({ kind: "error" as const, message: "unused" })),
    ...over,
  };
  return api;
}

const meAs = (role: WorkspaceRole): MeResponse => ({
  user: { id: "u1", email: "ana@acme.test", displayName: null },
  workspace: { id: "w1", name: "Acme" },
  role,
});

const labelInput = () => screen.getByLabelText("Label") as HTMLInputElement;
const keyInput = () => screen.getByLabelText("Key") as HTMLInputElement;

afterEach(cleanup);

describe("FieldsSettingsPage", () => {
  it("CUS-11 the page and the link by role", async () => {
    const admin = stub({ contacts: [def({ key: "tier" })] });
    render(<FieldsSettingsPage role="admin" customisation={admin} />);
    expect((await screen.findAllByText("tier")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Only admins can manage fields.")).toBeNull();
    cleanup();
    render(<WorkspaceHeader me={meAs("admin")} onSignOut={vi.fn(async () => {})} />);
    expect(screen.getByRole("link", { name: "Fields" }).getAttribute("href")).toBe("/settings/fields");
    cleanup();

    for (const role of ["member", "viewer"] as const) {
      const api = stub();
      render(<FieldsSettingsPage role={role} customisation={api} />);
      expect(screen.getByText("Only admins can manage fields.")).toBeTruthy();
      expect(screen.queryByLabelText("Label")).toBeNull();
      cleanup();
      for (const fn of Object.values(api)) expect(fn).not.toHaveBeenCalled();
      render(<WorkspaceHeader me={meAs(role)} onSignOut={vi.fn(async () => {})} />);
      expect(screen.queryByRole("link", { name: "Fields" })).toBeNull();
      cleanup();
    }
  });

  it("CUS-12 list, switch object, empty and failed load", async () => {
    let dealReads = 0;
    const api = stub(
      { contacts: [def({ key: "tier", label: "Tier", type: "choice", choices: ["basic", "pro"] }), def({ key: "seats", label: "Seats", type: "number" })] },
      {
        listFields: vi.fn(async (object: CustomFieldObject) => {
          if (object === "deals") {
            dealReads += 1;
            if (dealReads === 1) return { kind: "error" as const, message: "mycrm is unavailable right now. Please try again shortly." };
            return { kind: "ok" as const, value: [def({ key: "stage_note", label: "Stage note", object: "deals" })] };
          }
          if (object === "companies") return { kind: "ok" as const, value: [] };
          return {
            kind: "ok" as const,
            value: [
              def({ key: "tier", label: "Tier", type: "choice", choices: ["basic", "pro"] }),
              def({ key: "seats", label: "Seats", type: "number" }),
            ],
          };
        }),
      },
    );
    render(<FieldsSettingsPage role="admin" customisation={api} />);

    expect(await screen.findByText("Tier")).toBeTruthy();
    expect(screen.getByText("tier")).toBeTruthy();
    expect(screen.getByText("Seats")).toBeTruthy();
    expect(screen.getByText("seats")).toBeTruthy();
    expect(screen.getByText(/basic, pro/)).toBeTruthy();
    expect(api.listFields).toHaveBeenCalledWith("contacts");

    fireEvent.click(screen.getByRole("tab", { name: "Companies" }));
    expect(await screen.findByText("No fields yet.")).toBeTruthy();
    expect(screen.queryByText("Tier")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "Deals" }));
    expect((await screen.findByRole("alert")).textContent).toContain("mycrm is unavailable right now.");
    expect(screen.queryByText("No fields yet.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Stage note")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("CUS-13 add succeeds, and duplicate and cap failures keep the input", async () => {
    const api = stub();
    render(<FieldsSettingsPage role="admin" customisation={api} />);
    expect(await screen.findByText("No fields yet.")).toBeTruthy();

    fireEvent.change(labelInput(), { target: { value: "Renewal date" } });
    expect(keyInput().value).toBe("renewal_date");
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "date" } });
    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    expect(await screen.findByText("renewal_date")).toBeTruthy();
    expect(api.createField).toHaveBeenLastCalledWith({ object: "contacts", key: "renewal_date", label: "Renewal date", type: "date" });
    expect(labelInput().value).toBe("");
    expect(keyInput().value).toBe("");

    fireEvent.change(labelInput(), { target: { value: "Plan" } });
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "choice" } });
    fireEvent.change(screen.getByLabelText("Choices"), { target: { value: " basic, pro ," } });
    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    expect(await screen.findByText("plan")).toBeTruthy();
    expect(api.createField).toHaveBeenLastCalledWith({
      object: "contacts",
      key: "plan",
      label: "Plan",
      type: "choice",
      choices: ["basic", "pro"],
    });
    expect(labelInput().value).toBe("");

    const failures: Array<[string, string]> = [
      ["duplicate", "A field with this key already exists."],
      ["limit_reached", "This object already has 50 fields."],
    ];
    for (const [, message] of failures) {
      vi.mocked(api.createField).mockResolvedValueOnce({ kind: "error", message });
      fireEvent.change(labelInput(), { target: { value: "Region" } });
      fireEvent.click(screen.getByRole("button", { name: "Add field" }));
      expect((await screen.findByRole("alert")).textContent).toContain(message);
      expect(labelInput().value).toBe("Region");
      expect(keyInput().value).toBe("region");
      expect(screen.queryByText("region")).toBeNull();
    }
  });

  it("CUS-14 delete confirmation, success and failure", async () => {
    const api = stub({ contacts: [def({ key: "tier", label: "Tier" }), def({ key: "size", label: "Size" })] });
    vi.mocked(api.deleteField).mockResolvedValueOnce({ kind: "error", message: "Your role can't change fields." });
    render(<FieldsSettingsPage role="admin" customisation={api} />);
    expect(await screen.findByText("Tier")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Delete Tier" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("tier");
    expect(dialog.textContent).toMatch(/values on every record are deleted/i);
    const confirm = within(dialog).getByRole("button", { name: "Delete field" }) as HTMLButtonElement;
    const typed = within(dialog).getByLabelText("Type the key to confirm");
    expect(confirm.disabled).toBe(true);
    fireEvent.change(typed, { target: { value: "tie" } });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(typed, { target: { value: "tier" } });
    expect(confirm.disabled).toBe(false);

    fireEvent.click(confirm);
    expect(await screen.findByText("Your role can't change fields.")).toBeTruthy();
    expect(screen.getByText("Tier")).toBeTruthy();
    expect(api.deleteField).toHaveBeenCalledTimes(1);

    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete field" }));
    await waitFor(() => expect(screen.queryByText("Tier")).toBeNull());
    expect(api.deleteField).toHaveBeenLastCalledWith("id-tier", "tier");
    expect(screen.getByText("Size")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Delete Size" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Size")).toBeTruthy();
    expect(api.deleteField).toHaveBeenCalledTimes(2);
  });
});
