import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContactView, WorkspaceRole } from "@mycrm/shared";
import type { MergeSuggestionsApi, MergeSuggestionView } from "./api";
import { MergeSuggestionsPage } from "./MergeSuggestionsPage";

const STAMP = "2026-12-01T00:00:00.000Z";
const unavailable = { kind: "error" as const, message: "mycrm is unavailable right now. Please try again shortly." };

function contact(id: string, firstName: string, lastName: string | null, email: string | null): ContactView {
  return { id, companyId: null, firstName, lastName, email, phone: null, title: null, createdAt: STAMP, updatedAt: STAMP };
}

function suggestion(id: string, reason: string, score: number, keep: ContactView, drop: ContactView): MergeSuggestionView {
  return { id, score, reason, status: "pending", keep, drop, createdAt: STAMP };
}

const ID1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ID2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ID3 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const ana = suggestion(ID1, "same_email", 95, contact("c1", "Ana", "Lopez", "ana@acme.test"), contact("c2", "Anita", "Lopez", "anita@acme.test"));
const bo = suggestion(ID2, "same_phone", 60, contact("c3", "Bo", null, null), contact("c4", "Robert", "Stone", "robert@globex.test"));
const carl = suggestion(ID3, "same_name_same_company", 80, contact("c5", "Carl", "Diaz", "carl@acme.test"), contact("c6", "Karl", "Diaz", "karl@acme.test"));

const page = (suggestions: MergeSuggestionView[], next: string | null = null) => ({ kind: "ok" as const, value: { suggestions, next } });

function fake(over: Partial<MergeSuggestionsApi> = {}): MergeSuggestionsApi {
  return {
    list: vi.fn(async () => page([ana, bo])),
    scan: vi.fn(async () => ({ kind: "ok" as const, value: { created: 0 } })),
    accept: vi.fn(async () => ({ kind: "ok" as const, value: { keepId: "c1" } })),
    reject: vi.fn(async () => ({ kind: "ok" as const, value: null })),
    ...over,
  };
}

const open = (role: WorkspaceRole, api: MergeSuggestionsApi) => render(<MergeSuggestionsPage role={role} suggestions={api} />);
const rowOf = (button: HTMLElement) => button.closest("tr, li") as HTMLElement;

function deferred<T>() {
  let resolve: (v: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

afterEach(cleanup);

describe("MergeSuggestionsPage", () => {
  it("ENT-50 suggestions show contacts, reason, score and the kept contact", async () => {
    const list = vi
      .fn<MergeSuggestionsApi["list"]>()
      .mockResolvedValueOnce(page([ana, bo], "cursor-1"))
      .mockResolvedValueOnce(page([carl]));
    const { container } = open("member", fake({ list }));

    const anaRow = rowOf(await screen.findByRole("button", { name: "Merge into Ana Lopez" }));
    expect(anaRow.textContent).toContain("Ana Lopez");
    expect(anaRow.textContent).toContain("ana@acme.test");
    expect(anaRow.textContent).toContain("Anita Lopez");
    expect(anaRow.textContent).toContain("anita@acme.test");
    expect(anaRow.textContent).toContain("Same email");
    expect(anaRow.textContent).toContain("Match score: 95");
    expect(anaRow.textContent).toContain("Kept");

    const boRow = rowOf(screen.getByRole("button", { name: "Merge into Bo" }));
    expect(boRow.textContent).toContain("Same phone number");
    expect(boRow.textContent).toContain("Match score: 60");
    expect(boRow.textContent).toContain("Robert Stone");
    expect(container.textContent).not.toContain("null");
    expect(list).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByRole("button", { name: "Merge into Carl Diaz" })).toBeTruthy();
    expect(list).toHaveBeenCalledTimes(2);
    expect(list.mock.calls[1]?.[0]).toBe("cursor-1");
    expect(screen.getByRole("button", { name: "Merge into Ana Lopez" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    cleanup();

    open("member", fake({ list: vi.fn(async () => page([])) }));
    expect(await screen.findByText("No merge suggestions.")).toBeTruthy();
  });

  it("ENT-50 a failed load shows an alert and a failed load-more keeps the rows", async () => {
    const list = vi
      .fn<MergeSuggestionsApi["list"]>()
      .mockResolvedValueOnce(unavailable)
      .mockResolvedValueOnce(page([ana], "cursor-1"))
      .mockResolvedValueOnce(unavailable);
    open("member", fake({ list }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Merge into Ana Lopez" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("button", { name: "Merge into Ana Lopez" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Merge into Ana Lopez" })).toBeTruthy();
    expect(list).toHaveBeenCalledTimes(3);
  });

  it("ENT-51 scan reports the count and reloads, and a failed scan changes nothing", async () => {
    const first = deferred<Awaited<ReturnType<MergeSuggestionsApi["scan"]>>>();
    const scan = vi
      .fn<MergeSuggestionsApi["scan"]>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(unavailable);
    const list = vi.fn<MergeSuggestionsApi["list"]>().mockResolvedValue(page([ana]));
    open("member", fake({ scan, list }));
    await screen.findByRole("button", { name: "Merge into Ana Lopez" });
    expect(list).toHaveBeenCalledTimes(1);

    const button = screen.getByRole("button", { name: "Scan for duplicates" }) as HTMLButtonElement;
    fireEvent.click(button);
    expect(button.disabled).toBe(true);
    first.resolve({ kind: "ok", value: { created: 2 } });
    expect(await screen.findByText("Found 2 new suggestions.")).toBeTruthy();
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(button.disabled).toBe(false);

    fireEvent.click(button);
    expect(await screen.findByText("mycrm is unavailable right now. Please try again shortly.")).toBeTruthy();
    expect(scan).toHaveBeenCalledTimes(2);
    expect(list).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Merge into Ana Lopez" })).toBeTruthy();
  });

  it("ENT-52 merge removes the row and reject removes the row", async () => {
    const pendingAccept = deferred<Awaited<ReturnType<MergeSuggestionsApi["accept"]>>>();
    const accept = vi.fn<MergeSuggestionsApi["accept"]>().mockReturnValue(pendingAccept.promise);
    const reject = vi.fn<MergeSuggestionsApi["reject"]>().mockResolvedValue({ kind: "ok", value: null });
    const list = vi.fn<MergeSuggestionsApi["list"]>().mockResolvedValue(page([ana, bo]));
    open("member", fake({ list, accept, reject }));

    const mergeButton = (await screen.findByRole("button", { name: "Merge into Ana Lopez" })) as HTMLButtonElement;
    const anaRow = rowOf(mergeButton);
    fireEvent.click(mergeButton);
    expect(mergeButton.disabled).toBe(true);
    expect((within(anaRow).getByRole("button", { name: "Not the same person" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Merge into Bo" }) as HTMLButtonElement).disabled).toBe(false);
    pendingAccept.resolve({ kind: "ok", value: { keepId: "c1" } });

    expect(await screen.findByText("Merged into Ana Lopez.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Merge into Ana Lopez" })).toBeNull();
    expect(accept).toHaveBeenCalledTimes(1);
    expect(accept).toHaveBeenCalledWith(ID1);

    fireEvent.click(screen.getByRole("button", { name: "Not the same person" }));
    expect(await screen.findByText("Suggestion rejected.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Merge into Bo" })).toBeNull();
    expect(reject).toHaveBeenCalledTimes(1);
    expect(reject).toHaveBeenCalledWith(ID2);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("ENT-53 merge_conflict keeps the row and a retry succeeds", async () => {
    const accept = vi
      .fn<MergeSuggestionsApi["accept"]>()
      .mockResolvedValueOnce({ kind: "conflict" })
      .mockResolvedValueOnce({ kind: "ok", value: { keepId: "c1" } });
    open("member", fake({ list: vi.fn(async () => page([ana])), accept }));

    const mergeButton = (await screen.findByRole("button", { name: "Merge into Ana Lopez" })) as HTMLButtonElement;
    fireEvent.click(mergeButton);
    expect(await screen.findByText("This contact just received new mail. Try again.")).toBeTruthy();
    expect(mergeButton.disabled).toBe(false);
    expect((screen.getByRole("button", { name: "Not the same person" }) as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(mergeButton);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Merge into Ana Lopez" })).toBeNull());
    expect(accept).toHaveBeenCalledTimes(2);
  });

  it("ENT-53 already decided, forbidden and unavailable are handled per row", async () => {
    const accept = vi.fn<MergeSuggestionsApi["accept"]>(async (id) => {
      if (id === ID1) return { kind: "gone" as const };
      if (id === ID2) return { kind: "error" as const, message: "Your role can't merge contacts." };
      return unavailable;
    });
    open("member", fake({ list: vi.fn(async () => page([ana, bo, carl])), accept }));

    fireEvent.click(await screen.findByRole("button", { name: "Merge into Ana Lopez" }));
    expect(await screen.findByText("Someone already decided this suggestion.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Merge into Ana Lopez" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Merge into Bo" }));
    expect(await screen.findByText("Your role can't merge contacts.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Merge into Bo" }) as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Merge into Carl Diaz" }));
    expect(await screen.findByText("mycrm is unavailable right now. Please try again shortly.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Merge into Carl Diaz" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole("button", { name: "Merge into Bo" })).toBeTruthy();
  });

  it("ENT-54 a viewer sees suggestions without controls", async () => {
    open("viewer", fake({ list: vi.fn(async () => page([ana])) }));
    expect(await screen.findByText("Same email")).toBeTruthy();
    expect(screen.getAllByText(/Ana Lopez/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Scan for duplicates" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Merge into/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Not the same person" })).toBeNull();
  });
});
