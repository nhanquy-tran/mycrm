import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HistoryEntry, HistoryPage } from "@mycrm/shared";
import type { EvidenceApi } from "./api";
import { ValueHistoryPanel } from "./ValueHistoryPanel";

const ID1 = "11111111-1111-4111-8111-111111111111";

type Result = { kind: "ok"; value: HistoryPage } | { kind: "error"; message: string };

const person = (over: Partial<Extract<HistoryEntry, { kind: "person" }>> = {}): HistoryEntry => ({
  id: "p1",
  kind: "person",
  value: "ana.lee@acme.test",
  editedBy: "33333333-3333-4333-8333-333333333333",
  createdAt: "2026-12-02T10:00:00.000Z",
  ...over,
});

const ai = (over: Partial<Extract<HistoryEntry, { kind: "ai" }>> = {}): HistoryEntry => ({
  id: "a1",
  kind: "ai",
  value: "ana@acme.test",
  sourceType: "transcript",
  sourceId: "t-1",
  quote: "reach me at ana@acme.test",
  model: "model-one",
  task: "extract-contact",
  confidence: 0.9,
  createdAt: "2026-12-01T10:00:00.000Z",
  ...over,
});

const client = (...results: Result[]): EvidenceApi => {
  const queue = [...results];
  return {
    value: vi.fn(async () => ({ kind: "ok" as const, value: null })),
    history: vi.fn(async () => queue.shift() ?? { kind: "ok" as const, value: { items: [], next: null } }),
  };
};

const renderPanel = (api: EvidenceApi) =>
  render(<ValueHistoryPanel api={api} table="contacts" id={ID1} field="email" label="Email" />);

afterEach(cleanup);

describe("ValueHistoryPanel", () => {
  it("EVD-35 the panel lists entries and loads more", async () => {
    const api = client(
      { kind: "ok", value: { items: [person(), ai()], next: "cursor-1" } },
      { kind: "ok", value: { items: [ai({ id: "a0", value: "old@acme.test", quote: "older quote text" })], next: null } },
    );
    renderPanel(api);

    expect(await screen.findByText(/ana\.lee@acme\.test/)).toBeTruthy();
    expect(screen.getByText(/edited by a person/i)).toBeTruthy();
    expect(screen.getByText(/reach me at ana@acme\.test/)).toBeTruthy();
    expect(screen.getByText(/model-one/)).toBeTruthy();
    expect(screen.getByText(/transcript/)).toBeTruthy();
    // 0.9 * 100 = 90, and the person entry shows no confidence: only one percentage on screen
    expect(screen.getAllByText(/\d+%/)).toHaveLength(1);
    expect(screen.getByText(/90%/)).toBeTruthy();
    expect(api.history).toHaveBeenCalledWith("contacts", ID1, "email", undefined);

    fireEvent.click(screen.getByRole("button", { name: /load more/i }));
    expect(await screen.findByText(/older quote text/)).toBeTruthy();
    expect(screen.getByText(/ana\.lee@acme\.test/)).toBeTruthy();
    expect(screen.getByText(/reach me at ana@acme\.test/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /load more/i })).toBeNull();
    expect(api.history).toHaveBeenLastCalledWith("contacts", ID1, "email", "cursor-1");
  });

  it("EVD-35 the panel shows a retryable error and the empty state", async () => {
    const api = client({ kind: "error", message: "status 503" }, { kind: "ok", value: { items: [], next: null } });
    renderPanel(api);

    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(await screen.findByText("No values for this field yet.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(api.history).toHaveBeenCalledTimes(2);
  });

  it("CAP-92 a removed quote shows Source removed in the history", async () => {
    const api = client({
      kind: "ok",
      value: {
        items: [ai({ id: "a1", value: "gone@acme.test", quote: null }), ai({ id: "a2", value: "kept@acme.test", quote: "kept text" })],
        next: null,
      },
    });
    const { container } = renderPanel(api);

    expect(await screen.findByText("Source removed")).toBeTruthy();
    expect(screen.getByText(/gone@acme\.test/)).toBeTruthy();
    expect(screen.getAllByText(/model-one/)).toHaveLength(2);
    expect(screen.getAllByText(/transcript/)).toHaveLength(2);
    expect(screen.getAllByText(/90%/)).toHaveLength(2);
    const quotes = Array.from(container.querySelectorAll("blockquote")).map((q) => q.textContent);
    expect(quotes).toEqual(["kept text"]);
  });

  it("EVD-37 a quote containing markup is not interpreted", async () => {
    const quote = "<img src=x onerror=alert(1)><b>hi</b>";
    const api = client({ kind: "ok", value: { items: [ai({ quote, value: "<b>bold</b>" })], next: null } });
    const { container } = renderPanel(api);

    expect(await screen.findByText(quote)).toBeTruthy();
    expect(screen.getByText("<b>bold</b>", { exact: false })).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
  });
});
