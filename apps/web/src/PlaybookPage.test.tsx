import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MeResponse } from "@mycrm/shared";
import type { ApiClient } from "./api";
import type { PlaybookApi } from "./playbookApi";
import { Root } from "./Root";

const meAs = (role: MeResponse["role"]): MeResponse => ({
  user: { id: "u1", email: "ana@acme.test", displayName: null },
  workspace: { id: "w1", name: "Acme" },
  role,
});

const api = (role: MeResponse["role"]): ApiClient => ({
  me: vi.fn(async () => ({ kind: "ok" as const, me: meAs(role) })),
  signOut: vi.fn(async () => true),
  auditEvents: vi.fn(async () => ({ kind: "error" as const })),
});

const entries = {
  audience: { section: "audience" as const, version: 1, body: "Dentists", updatedAt: "2026-01-01T00:00:00.000Z" },
  approach: null,
  stages: null,
};

const playbook = (save: PlaybookApi["save"]): PlaybookApi => ({
  load: vi.fn(async () => ({ kind: "ok" as const, value: entries })),
  save,
});

afterEach(cleanup);

describe("PlaybookPage", () => {
  it("MEM-48 an admin edits and saves, a member reads only", async () => {
    const save = vi.fn<PlaybookApi["save"]>(async () => ({ kind: "ok" as const, value: { version: 2 } }));
    window.history.replaceState(null, "", "/settings/playbook");
    render(<Root api={api("admin")} playbook={playbook(save)} navigate={vi.fn()} />);

    expect(await screen.findByRole("link", { name: "Playbook" })).toBeTruthy();
    // sections are in order: audience, approach, stages
    const fields = (await screen.findAllByRole("textbox")) as HTMLTextAreaElement[];
    expect(fields).toHaveLength(3);
    expect(fields[0]?.value).toBe("Dentists");
    fireEvent.change(fields[0] as HTMLTextAreaElement, { target: { value: "Dentists and vets" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0] as HTMLElement);

    await waitFor(() => expect(screen.getByText(/Saved/)).toBeTruthy());
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith("audience", "Dentists and vets", 1);
    expect(screen.getByText(/Saved/).textContent).toContain("2");
    cleanup();

    window.history.replaceState(null, "", "/settings/playbook");
    render(<Root api={api("member")} playbook={playbook(save)} navigate={vi.fn()} />);
    await waitFor(() => expect(screen.queryByDisplayValue("Dentists") ?? screen.queryByText("Dentists")).not.toBeNull());
    expect(screen.queryByRole("link", { name: "Playbook" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    for (const field of screen.queryAllByRole("textbox") as HTMLTextAreaElement[]) expect(field.readOnly).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("MEM-49 save failures show alerts and keep the text", async () => {
    const save = vi
      .fn<PlaybookApi["save"]>()
      .mockResolvedValueOnce({ kind: "error", status: 409, error: "version_conflict" })
      .mockResolvedValueOnce({ kind: "error", status: 400, error: "invalid_playbook" })
      .mockResolvedValueOnce({ kind: "error", status: 503, error: "unavailable" });
    window.history.replaceState(null, "", "/settings/playbook");
    render(<Root api={api("admin")} playbook={playbook(save)} navigate={vi.fn()} />);

    const fields = (await screen.findAllByRole("textbox")) as HTMLTextAreaElement[];
    const approach = fields[1] as HTMLTextAreaElement;
    fireEvent.change(approach, { target: { value: "Demo first" } });
    const saveApproach = () => fireEvent.click(screen.getAllByRole("button", { name: "Save" })[1] as HTMLElement);

    saveApproach();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/changed.*reload|reload/i));
    expect(approach.value).toBe("Demo first");

    saveApproach();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/2000/));
    expect(approach.value).toBe("Demo first");

    saveApproach();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/nothing was saved/i));
    expect(approach.value).toBe("Demo first");
    expect(save).toHaveBeenCalledTimes(3);
    expect(save).toHaveBeenNthCalledWith(1, "approach", "Demo first", 0);
    cleanup();

    const broken: PlaybookApi = { load: vi.fn(async () => ({ kind: "error" as const, status: 503, error: "unavailable" })), save };
    window.history.replaceState(null, "", "/settings/playbook");
    render(<Root api={api("admin")} playbook={broken} navigate={vi.fn()} />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });
});
