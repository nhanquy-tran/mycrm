import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExclusionRuleView, WorkspaceRole } from "@mycrm/shared";
import type { ExclusionsApi } from "./api";
import { ExclusionsPage } from "./ExclusionsPage";

const STAMP = "2026-12-01T00:00:00.000Z";
const existing: ExclusionRuleView = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", kind: "domain", value: "old.example.com", createdAt: STAMP };
const created: ExclusionRuleView = { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", kind: "domain", value: "news.example.com", createdAt: STAMP };
const unavailable = { kind: "error" as const, message: "mycrm is unavailable right now. Please try again shortly." };

function fake(over: Partial<ExclusionsApi> = {}): ExclusionsApi {
  return {
    list: vi.fn(async () => ({ kind: "ok" as const, value: [existing] })),
    add: vi.fn(async () => ({ kind: "ok" as const, value: created })),
    remove: vi.fn(async () => ({ kind: "ok" as const, value: null })),
    ...over,
  };
}

const open = (role: WorkspaceRole, api: ExclusionsApi) => render(<ExclusionsPage role={role} exclusions={api} />);

afterEach(cleanup);

describe("ExclusionsPage", () => {
  it("CAP-17 a member lists rules and adds and removes them on the page", async () => {
    const api = fake();
    open("member", api);
    expect(await screen.findByText("old.example.com")).toBeTruthy();

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "domain" } });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "news.example.com" } });
    fireEvent.click(screen.getByRole("button", { name: /add/i }));
    expect(await screen.findByText("news.example.com")).toBeTruthy();
    expect(api.add).toHaveBeenCalledWith({ kind: "domain", value: "news.example.com" });
    expect(screen.getByText("old.example.com")).toBeTruthy();

    const buttons = screen.getAllByRole("button", { name: /remove/i });
    expect(buttons).toHaveLength(2);
    const row = screen.getByText("old.example.com").closest("li, tr") as HTMLElement;
    fireEvent.click(row.querySelector("button") as HTMLButtonElement);
    await waitFor(() => expect(screen.queryByText("old.example.com")).toBeNull());
    expect(api.remove).toHaveBeenCalledWith(existing.id);
    expect(screen.getByText("news.example.com")).toBeTruthy();
  });

  it("CAP-17 a viewer sees rules read-only and a failure shows an error", async () => {
    const viewerApi = fake();
    open("viewer", viewerApi);
    expect(await screen.findByText("old.example.com")).toBeTruthy();
    expect(screen.getByText("Only members can manage exclusion rules.")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /add|remove/i })).toBeNull();
    cleanup();

    const api = fake({ add: vi.fn(async () => unavailable) });
    open("member", api);
    expect(await screen.findByText("old.example.com")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "fail.example.com" } });
    fireEvent.click(screen.getByRole("button", { name: /add/i }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("old.example.com")).toBeTruthy();
    expect(screen.queryByText("fail.example.com", { selector: "li *, tr *, li, tr" })).toBeNull();
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("fail.example.com");
  });
});
