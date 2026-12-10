import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeResponse, WorkspaceRole } from "@mycrm/shared";
import type { ApiClient, ProposalsApi } from "./api";
import { ImportPage } from "./ImportPage";
import type { ApplyResult, BatchPreview, ImportApi, ImportResult, UndoResult } from "./importApi";
import { Root } from "./Root";
import { WorkspaceHeader } from "./WorkspaceHeader";

beforeEach(() => {
  vi.stubGlobal("fetch", async () => ({ ok: true }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ok = <T,>(value: T): ImportResult<T> => ({ kind: "ok", value });
const err = <T,>(code: string): ImportResult<T> => ({ kind: "error", code, message: `failed ${code}` });

const batch = (over: Partial<BatchPreview> = {}): BatchPreview => ({
  id: "b1",
  object: "contacts",
  status: "previewed",
  expires_at: "2026-12-11T10:00:00.000Z",
  counts: { rows: 2, create: 1, update: 1, error: 0 },
  preview: {
    create: [{ row: 1, fields: { name: "Ana Lopez", email: "ana@example.test" } }],
    update: [{ row: 2, record_id: "r9", fields: { name: "Bo Chen" } }],
    error: [],
  },
  ...over,
});
const applied = (counts: ApplyResult["counts"], status: ApplyResult["status"] = "committed", id = "b1"): ApplyResult => ({ id, status, counts });
const undone = (): UndoResult => ({
  id: "b1",
  status: "undone",
  counts: { deleted: 2, restored: 1, kept: 1, missing: 0 },
  undone: [],
  kept: [{ rowNumber: 5, recordId: "r5", reason: "edited" }],
});

type Fake = { [K in keyof ImportApi]: ReturnType<typeof vi.fn<ImportApi[K]>> };
function fakeImport(over: Partial<ImportApi> = {}): Fake {
  return {
    dryRun: vi.fn<ImportApi["dryRun"]>(async () => ok(batch())),
    apply: vi.fn<ImportApi["apply"]>(async () => ok(applied({ applied: 2, skipped: 0, failed: 0 }))),
    undo: vi.fn<ImportApi["undo"]>(async () => ok(undone())),
    ...over,
  } as Fake;
}

const CSV = "Full Name,Mail,Colour\nAna,ana@example.test,red\n";
function csvFile(name = "people.csv", text = CSV) {
  const bytes = new TextEncoder().encode(text);
  const f = new File([bytes], name, { type: "text/csv" });
  Object.defineProperty(f, "arrayBuffer", {
    value: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    configurable: true,
  });
  return f;
}
const choose = (f: File) => fireEvent.change(screen.getByLabelText("CSV file"), { target: { files: [f] } });
const pick = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const clickPreview = () => fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
const text = (c: HTMLElement) => (c.textContent ?? "").replace(/\s+/g, " ");

async function previewed(api: Fake, role: WorkspaceRole = "admin") {
  const view = render(<ImportPage role={role} importApi={api} />);
  choose(csvFile());
  pick("Object", "contacts");
  pick("Template", "hubspot");
  await waitFor(() => expect((screen.getByRole("button", { name: "Preview import" }) as HTMLButtonElement).disabled).toBe(false));
  clickPreview();
  await waitFor(() => expect(api.dryRun).toHaveBeenCalled());
  await screen.findByText(/Rows:\s*\d/);
  return view;
}
async function appliedState(api: Fake, role: WorkspaceRole = "admin") {
  const view = await previewed(api, role);
  fireEvent.click(await screen.findByRole("button", { name: "Apply import" }));
  await screen.findByText(/Applied:\s*\d/);
  return view;
}
const alertText = () => text(screen.getByRole("alert"));

const me = (role: WorkspaceRole): MeResponse => ({ user: { id: "u1", email: "ana@acme.test", displayName: null }, workspace: { id: "w1", name: "Acme" }, role });
const fakeApi = (role: WorkspaceRole): ApiClient => ({
  me: vi.fn(async () => ({ kind: "ok" as const, me: me(role) })),
  signOut: vi.fn(async () => true),
  auditEvents: vi.fn(async () => ({ kind: "error" as const })),
});
const proposals = { list: async () => ({ kind: "error" }) } as unknown as ProposalsApi;

describe("ImportPage", () => {
  it("IMP-48 link and page by role", async () => {
    for (const role of ["viewer", "member", "admin"] as const) {
      const header = render(<WorkspaceHeader me={me(role)} onSignOut={async () => undefined} />);
      const link = screen.queryByRole("link", { name: "Import" });
      if (role === "viewer") expect(link).toBeNull();
      else expect(link?.getAttribute("href")).toBe("/settings/import");
      header.unmount();
    }

    for (const role of ["viewer", "member", "admin"] as const) {
      window.history.replaceState(null, "", "/settings/import");
      const importApi = fakeImport();
      const view = render(<Root api={fakeApi(role)} importApi={importApi} proposals={proposals} navigate={vi.fn()} />);
      if (role === "viewer") {
        await screen.findByText("Importing is for members and admins");
        expect(screen.queryByLabelText("CSV file")).toBeNull();
        expect(screen.queryByRole("link", { name: "Import" })).toBeNull();
      } else {
        await screen.findByLabelText("CSV file");
        expect(screen.queryByText("Importing is for members and admins")).toBeNull();
        expect(screen.getByRole("link", { name: "Import" }).getAttribute("href")).toBe("/settings/import");
      }
      expect(importApi.dryRun).not.toHaveBeenCalled();
      expect(importApi.apply).not.toHaveBeenCalled();
      expect(importApi.undo).not.toHaveBeenCalled();
      view.unmount();
    }
  });

  it("IMP-49 too large and not UTF-8", async () => {
    const api = fakeImport();
    render(<ImportPage role="member" importApi={api} />);

    const big = csvFile("big.csv", "a,b\n");
    Object.defineProperty(big, "size", { value: 10_485_761 });
    const read = vi.fn(async () => new ArrayBuffer(0));
    Object.defineProperty(big, "arrayBuffer", { value: read });
    choose(big);
    await screen.findByText(/too large/i);
    expect(read).not.toHaveBeenCalled();

    const bytes = new Uint8Array([0x61, 0x2c, 0x62, 0x0a, 0xff, 0xfe]);
    const bad = new File([bytes], "bad.csv");
    Object.defineProperty(bad, "arrayBuffer", { value: async () => bytes.buffer });
    choose(bad);
    await screen.findByText(/UTF-8/);
    expect(screen.queryByText(/too large/i)).toBeNull();
    const previewBtn = screen.queryByRole("button", { name: "Preview import" }) as HTMLButtonElement | null;
    if (previewBtn && !previewBtn.disabled) fireEvent.click(previewBtn);
    expect(api.dryRun).not.toHaveBeenCalled();

    choose(csvFile());
    await waitFor(() => expect((screen.getByRole("button", { name: "Preview import" }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByText(/UTF-8/)).toBeNull();
    expect(api.dryRun).not.toHaveBeenCalled();
  });

  it("IMP-50 HubSpot template, then a custom mapping with a custom field", async () => {
    const api = fakeImport();
    render(<ImportPage role="member" importApi={api} />);
    choose(csvFile());
    pick("Object", "contacts");
    pick("Template", "hubspot");
    await waitFor(() => expect((screen.getByRole("button", { name: "Preview import" }) as HTMLButtonElement).disabled).toBe(false));
    expect(Array.from((screen.getByLabelText("Object") as HTMLSelectElement).options).map((o) => o.value)).toEqual(
      expect.arrayContaining(["contacts", "companies", "deals"]),
    );
    expect(Array.from((screen.getByLabelText("Template") as HTMLSelectElement).options).map((o) => o.value)).toEqual(
      expect.arrayContaining(["pipedrive", "hubspot", "custom"]),
    );
    clickPreview();
    await waitFor(() => expect(api.dryRun).toHaveBeenCalledTimes(1));
    const first = api.dryRun.mock.calls[0]?.[0];
    expect(first).toMatchObject({ object: "contacts", template: "hubspot", csv: CSV });
    expect(first?.overrides).toBeUndefined();

    pick("Template", "custom");
    pick("Target for Full Name", "name");
    pick("Target for Mail", "email");
    pick("Target for Colour", "custom");
    fireEvent.change(screen.getByLabelText("Custom field key for Colour"), { target: { value: "colour" } });
    clickPreview();
    await waitFor(() => expect(api.dryRun).toHaveBeenCalledTimes(2));
    const second = api.dryRun.mock.calls[1]?.[0];
    expect(second?.template).toBeUndefined();
    expect(second?.overrides).toEqual({ "0": "name", "1": "email", "2": "custom.colour" });
    expect(second?.csv).toBe(CSV);

    cleanup();
    const api2 = fakeImport();
    render(<ImportPage role="member" importApi={api2} />);
    choose(csvFile("open.csv", 'Name,"Mail\nAna,a@x.test\n'));
    pick("Object", "contacts");
    pick("Template", "custom");
    await screen.findByRole("alert");
    expect(alertText()).toMatch(/header/i);
    const btn = screen.queryByRole("button", { name: "Preview import" }) as HTMLButtonElement | null;
    if (btn && !btn.disabled) fireEvent.click(btn);
    expect(api2.dryRun).not.toHaveBeenCalled();
  });

  it("IMP-51 counts, samples, errors and an all-error file", async () => {
    const full = batch({
      counts: { rows: 5, create: 2, update: 1, error: 2 },
      preview: {
        create: [
          { row: 1, fields: { name: "<b>x</b>", email: "one@example.test" } },
          { row: 2, fields: { name: "Dana Fox", email: "dana@example.test" } },
        ],
        update: [{ row: 5, record_id: "r7", fields: { name: "Eli Ray" } }],
        error: [
          { row: 3, code: "missing_required" },
          { row: 4, code: "duplicate_in_file" },
        ],
      },
    });
    const first = await previewed(fakeImport({ dryRun: vi.fn(async () => ok(full)) }));
    const t = text(first.container);
    expect(t).toMatch(/Rows:\s*5/);
    expect(t).toMatch(/Create:\s*2/);
    expect(t).toMatch(/Update:\s*1/);
    expect(t).toMatch(/Errors:\s*2/);
    for (const v of ["Dana Fox", "Eli Ray", "one@example.test", "Row 3: missing_required", "Row 4: duplicate_in_file"]) expect(t).toContain(v);
    expect(t).toContain("<b>x</b>");
    expect(first.container.querySelector("b")).toBeNull();
    expect((screen.getByRole("button", { name: "Apply import" }) as HTMLButtonElement).disabled).toBe(false);
    first.unmount();

    const none = batch({
      counts: { rows: 2, create: 0, update: 0, error: 2 },
      preview: { create: [], update: [], error: [{ row: 1, code: "missing_required" }, { row: 2, code: "invalid_email" }] },
    });
    const second = await previewed(fakeImport({ dryRun: vi.fn(async () => ok(none)) }));
    expect(text(second.container)).toContain("Row 2: invalid_email");
    expect(screen.queryByRole("button", { name: "Apply import" })).toBeNull();
  });

  it("IMP-52 invalid mapping and 503", async () => {
    const dryRun = vi.fn<ImportApi["dryRun"]>();
    dryRun.mockResolvedValueOnce(err("invalid_mapping")).mockResolvedValueOnce(err("unavailable")).mockResolvedValueOnce(ok(batch()));
    const { container } = render(<ImportPage role="member" importApi={fakeImport({ dryRun })} />);
    choose(csvFile("people.csv"));
    pick("Object", "deals");
    pick("Template", "pipedrive");
    await waitFor(() => expect((screen.getByRole("button", { name: "Preview import" }) as HTMLButtonElement).disabled).toBe(false));

    clickPreview();
    await screen.findByRole("alert");
    const a = alertText();
    expect(text(container)).not.toMatch(/Rows:\s*\d/);
    expect(text(container)).toContain("people.csv");

    clickPreview();
    await waitFor(() => expect(dryRun).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(alertText()).not.toBe(a));
    expect(alertText().length).toBeGreaterThan(0);
    expect(text(container)).not.toMatch(/Rows:\s*\d/);
    expect(text(container)).toContain("people.csv");
    expect((screen.getByLabelText("Object") as HTMLSelectElement).value).toBe("deals");
    expect((screen.getByLabelText("Template") as HTMLSelectElement).value).toBe("pipedrive");

    clickPreview();
    await screen.findByText(/Rows:\s*2/);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(dryRun.mock.calls[2]?.[0]).toMatchObject({ object: "deals", template: "pipedrive" });
  });

  it("IMP-53 a double click applies once and a partial result is explained", async () => {
    let release: (r: ImportResult<ApplyResult>) => void = () => undefined;
    const pending = new Promise<ImportResult<ApplyResult>>((resolve) => {
      release = resolve;
    });
    const api = fakeImport({ apply: vi.fn<ImportApi["apply"]>(() => pending) });
    const first = await previewed(api);
    const button = await screen.findByRole("button", { name: "Apply import" });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect((screen.getByRole("button", { name: "Apply import" }) as HTMLButtonElement).disabled).toBe(true));
    expect(api.apply).toHaveBeenCalledTimes(1);
    expect(api.apply).toHaveBeenCalledWith("b1");
    release(ok(applied({ applied: 2, skipped: 1, failed: 0 })));
    await screen.findByText(/Applied:\s*2/);
    const t = text(first.container);
    expect(t).toMatch(/Skipped:\s*1/);
    expect(t).toMatch(/Failed:\s*0/);
    expect(t).toMatch(/committed/i);
    expect(t).not.toMatch(/Rows:\s*\d/);
    expect(screen.queryByRole("button", { name: "Apply import" })).toBeNull();
    expect(t).not.toMatch(/not applied/i);
    expect(api.apply).toHaveBeenCalledTimes(1);
    first.unmount();

    let release2: (r: ImportResult<ApplyResult>) => void = () => undefined;
    const pending2 = new Promise<ImportResult<ApplyResult>>((resolve) => {
      release2 = resolve;
    });
    const api2 = fakeImport({
      dryRun: vi.fn(async () => ok(batch({ id: "b2" }))),
      apply: vi.fn<ImportApi["apply"]>(() => pending2),
    });
    const second = await previewed(api2);
    const button2 = await screen.findByRole("button", { name: "Apply import" });
    fireEvent.click(button2);
    fireEvent.click(button2);
    release2(ok(applied({ applied: 0, skipped: 0, failed: 3 }, "partial", "b2")));
    await screen.findByText(/Failed:\s*3/);
    expect(api2.apply).toHaveBeenCalledTimes(1);
    expect(api2.apply).toHaveBeenCalledWith("b2");
    expect(text(second.container)).toMatch(/some rows were not applied/i);
    expect(text(second.container)).not.toMatch(/Rows:\s*\d/);
  });

  it("IMP-54 409, 404 expired and 503", async () => {
    const seen: string[] = [];
    for (const code of ["not_applicable", "expired", "unavailable"]) {
      const api = fakeImport({ apply: vi.fn(async () => err<ApplyResult>(code)) });
      const view = await previewed(api);
      fireEvent.click(await screen.findByRole("button", { name: "Apply import" }));
      await screen.findByRole("alert");
      await waitFor(() => expect(api.apply).toHaveBeenCalledTimes(1));
      seen.push(alertText());
      expect(text(view.container)).not.toMatch(/Applied:\s*\d/);
      expect(screen.queryByRole("button", { name: "Undo import" })).toBeNull();
      if (code === "unavailable") {
        expect((screen.getByRole("button", { name: "Apply import" }) as HTMLButtonElement).disabled).toBe(false);
      } else {
        expect(screen.queryByRole("button", { name: "Apply import" })).toBeNull();
        expect(screen.getByRole("button", { name: "Start again" })).toBeTruthy();
      }
      view.unmount();
    }
    expect(new Set(seen).size).toBe(3);
  });

  it("IMP-55 confirm, cancel, counts and the member view", async () => {
    const api = fakeImport();
    const view = await appliedState(api, "admin");
    fireEvent.click(screen.getByRole("button", { name: "Undo import" }));
    let dialog = await screen.findByRole("dialog");
    const d = text(dialog);
    expect(d).toMatch(/deleted/i);
    expect(d).toMatch(/put back/i);
    expect(d).toMatch(/edited or linked/i);
    expect(d).toMatch(/kept/i);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.undo).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Undo import" }));
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm undo" }));
    await screen.findByText(/Deleted:\s*2/);
    const t = text(view.container);
    expect(t).toMatch(/Restored:\s*1/);
    expect(t).toMatch(/Kept:\s*1/);
    expect(t).toMatch(/Missing:\s*0/);
    expect(t).toContain("edited");
    expect(api.undo).toHaveBeenCalledTimes(1);
    expect(api.undo).toHaveBeenCalledWith("b1");
    expect(screen.queryByRole("button", { name: "Undo import" })).toBeNull();
    view.unmount();

    const memberApi = fakeImport();
    await appliedState(memberApi, "member");
    expect(screen.queryByRole("button", { name: "Undo import" })).toBeNull();
  });

  it("IMP-56 expired window, already undone and a 503", async () => {
    const seen: string[] = [];
    for (const code of ["undo_expired", "already_undone", "unavailable"]) {
      const api = fakeImport({ undo: vi.fn(async () => err<UndoResult>(code)) });
      const view = await appliedState(api, "admin");
      fireEvent.click(screen.getByRole("button", { name: "Undo import" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Confirm undo" }));
      await screen.findByRole("alert");
      expect(api.undo).toHaveBeenCalledTimes(1);
      seen.push(alertText());
      expect(text(view.container)).not.toMatch(/Deleted:\s*\d/);
      if (code === "unavailable") expect(screen.getByRole("button", { name: "Undo import" })).toBeTruthy();
      else expect(screen.queryByRole("button", { name: "Undo import" })).toBeNull();
      view.unmount();
    }
    expect(new Set(seen).size).toBe(3);
  });
});
