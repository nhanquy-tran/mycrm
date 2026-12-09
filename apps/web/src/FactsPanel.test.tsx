import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FactEntry, FactsPage } from "@mycrm/shared";
import type { FactsApi, FactsListResult } from "./api";
import { FactsPanel } from "./FactsPanel";

const ID1 = "11111111-1111-4111-8111-111111111111";

const fact = (over: Partial<FactEntry> = {}): FactEntry => ({
  id: "f1",
  predicate: "title",
  object: "Chief of staff",
  validFrom: "2026-02-01T00:00:00.000Z",
  validTo: null,
  retiredAt: null,
  source: "person",
  ...over,
});

const ok = (items: FactEntry[], next: string | null = null): FactsListResult => ({ kind: "ok", value: { items, next } as FactsPage });

const client = (...results: FactsListResult[]): FactsApi => {
  const queue = [...results];
  return { list: vi.fn(async () => queue.shift() ?? ok([])) };
};

const renderPanel = (api: FactsApi) => render(<FactsPanel api={api} table="contacts" id={ID1} />);

afterEach(cleanup);

describe("FactsPanel", () => {
  it("MEM-24 current and retired facts are shown with source, confidence and dates", async () => {
    const api = client(
      ok([
        fact({ id: "a1", predicate: "stage", object: "Customer", source: "ai", confidence: 0.8, model: "model-one", sourceType: "message", quote: "we signed" }),
        fact({ id: "p1", predicate: "title", object: "Chief of staff" }),
        fact({ id: "r1", predicate: "city", object: "Oslo", validFrom: "2026-01-01T00:00:00.000Z", validTo: "2026-03-01T00:00:00.000Z", retiredAt: "2026-03-01T00:00:00.000Z" }),
        fact({ id: "x1", predicate: "note", object: "<b>x</b>" }),
      ]),
    );
    const { container } = renderPanel(api);

    expect(await screen.findByText(/Customer/)).toBeTruthy();
    // 0.8 * 100 = 80
    expect(screen.getByText(/80%/)).toBeTruthy();
    expect(screen.getByText(/model-one/)).toBeTruthy();
    expect(screen.getAllByText(/edited by a person/i).length).toBeGreaterThan(0);

    const del = container.querySelector("del");
    expect(del?.textContent).toContain("Oslo");
    expect(del?.textContent).toContain("2026-01-01");
    expect(del?.textContent).toContain("2026-03-01");
    expect(container.querySelectorAll("del")).toHaveLength(1);

    expect(container.textContent).toContain("<b>x</b>");
    expect(container.querySelector("b")).toBeNull();
    expect(api.list).toHaveBeenCalledWith("contacts", ID1, expect.anything());
  });

  it("MEM-24 empty, error with retry and load more", async () => {
    const empty = renderPanel(client(ok([])));
    expect(await screen.findByText(/no facts/i)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    empty.unmount();

    const api = client(
      { kind: "error", message: "status 503" },
      ok([fact({ id: "f1", object: "First page fact" })], "cursor-1"),
      ok([fact({ id: "f2", object: "Second page fact" })]),
    );
    renderPanel(api);

    expect((await screen.findByRole("alert")).textContent).toContain("We could not load facts.");
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(await screen.findByText(/First page fact/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /load more/i }));
    expect(await screen.findByText(/Second page fact/)).toBeTruthy();
    expect(screen.getByText(/First page fact/)).toBeTruthy();
    const calls = (api.list as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls[2]?.[2]).toMatchObject({ cursor: "cursor-1" });
    expect(screen.queryByRole("button", { name: /load more/i })).toBeNull();
  });

  it("MEM-25 choosing and clearing a date", async () => {
    const api = client(
      ok([fact({ id: "f1", object: "Current fact" })]),
      ok([fact({ id: "f2", object: "February fact" })]),
      ok([fact({ id: "f1", object: "Current fact" })]),
    );
    const { container } = renderPanel(api);
    expect(await screen.findByText(/Current fact/)).toBeTruthy();

    const input = container.querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: "2026-02-01" } });

    expect(await screen.findByText(/February fact/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: /as of/i })).toBeTruthy();
    const calls = (api.list as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls[1]?.[2]).toMatchObject({ asOf: "2026-02-01T23:59:59.999Z" });

    fireEvent.change(input, { target: { value: "" } });
    await waitFor(() => expect(screen.getByText(/Current fact/)).toBeTruthy());
    expect(screen.queryByText(/February fact/)).toBeNull();
    expect(screen.queryByRole("heading", { name: /as of/i })).toBeNull();
    expect(calls[2]?.[2]?.asOf).toBeUndefined();
  });
});
