import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActionClass, ProposalSourceType, ProposalView, WorkspaceRole } from "@mycrm/shared";
import type { ProposalsApi, ProposalsDecideResult, ProposalsListResult } from "./api";
import { InboxPage } from "./InboxPage";

afterEach(cleanup);

const proposal = (
  id: string,
  over: Partial<ProposalView> & { actionClass?: ActionClass; sourceType?: ProposalSourceType } = {},
): ProposalView => ({
  id,
  actionClass: "merge",
  summary: `Summary ${id}`,
  sourceType: "message",
  sourceId: `src-${id}`,
  evidenceQuote: `Quote ${id}`,
  status: "pending",
  createdAt: "2026-12-09T08:00:00.000Z",
  decidedBy: null,
  decidedAt: null,
  rejectReason: null,
  undoable: false,
  undoneBy: null,
  undoneAt: null,
  ...over,
});

const ok = (rows: ProposalView[], next: string | null = null): ProposalsListResult => ({ kind: "ok", rows, next });
const decided = (...pairs: [string, string][]): ProposalsDecideResult => ({
  kind: "ok",
  results: pairs.map(([id, outcome]) => ({ id, outcome })),
});

function client(over: Partial<ProposalsApi> = {}): ProposalsApi {
  return {
    list: vi.fn(async () => ok([])),
    decide: vi.fn(async () => ({ kind: "error" as const })),
    ...over,
  };
}

const page = (proposals: ProposalsApi, role: WorkspaceRole = "member") =>
  render(<InboxPage role={role} proposals={proposals} />);
const boxes = () => screen.getAllByRole("checkbox") as HTMLInputElement[];
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("InboxPage", () => {
  it("DEC-41 rows show class, summary, quote and source, and Load more appends", async () => {
    const hostile = "<b>Call me</b> https://x.test";
    const list = vi
      .fn<ProposalsApi["list"]>()
      .mockResolvedValueOnce(
        ok(
          [
            proposal("p1", { actionClass: "merge", sourceType: "message", evidenceQuote: hostile }),
            proposal("p2", { actionClass: "stage_move", sourceType: "transcript" }),
          ],
          "cur2",
        ),
      )
      .mockResolvedValueOnce(ok([proposal("p3", { actionClass: "delete", sourceType: "instruction" })]));
    const { container } = page(client({ list }));
    await screen.findByText("Summary p1");
    expect(screen.getByText("Summary p2")).toBeTruthy();
    expect(screen.getByText(hostile)).toBeTruthy();
    expect(container.querySelector("blockquote b")).toBeNull();
    expect(container.querySelector("blockquote a")).toBeNull();
    expect(container.querySelectorAll("blockquote")).toHaveLength(2);
    expect(screen.getByText("Move stage")).toBeTruthy();
    expect(screen.getByText("Transcript")).toBeTruthy();

    fireEvent.click(button("Load more"));
    await screen.findByText("Summary p3");
    expect(list).toHaveBeenCalledTimes(2);
    expect(list.mock.calls[1]?.[0]).toEqual(expect.objectContaining({ cursor: "cur2" }));
    expect(screen.getByText("Delete")).toBeTruthy();
    expect(screen.getByText("Typed request")).toBeTruthy();
    const order = Array.from(container.querySelectorAll("blockquote")).map((q) => q.textContent);
    expect(order).toEqual([hostile, "Quote p2", "Quote p3"]);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("DEC-41 an empty inbox says so", async () => {
    page(client());
    await screen.findByText("Nothing waiting for you.");
    expect(screen.queryByRole("button", { name: /Approve selected|Reject selected/ })).toBeNull();
  });

  it("DEC-41 the empty state waits for the last page", async () => {
    const list = vi
      .fn<ProposalsApi["list"]>()
      .mockResolvedValueOnce(ok([], "c1"))
      .mockResolvedValueOnce(ok([proposal("a1")], "c2"))
      .mockResolvedValueOnce(ok([proposal("a2")]));
    const decide = vi
      .fn<ProposalsApi["decide"]>()
      .mockResolvedValueOnce(decided(["a1", "done"]))
      .mockResolvedValueOnce(decided(["a2", "done"]));
    page(client({ list, decide }));
    await screen.findByText("Summary a1");
    expect(screen.queryByText("Nothing waiting for you.")).toBeNull();
    expect(list.mock.calls[1]?.[0]).toEqual(expect.objectContaining({ cursor: "c1" }));

    fireEvent.click(button("Select all shown"));
    fireEvent.click(button("Approve selected"));
    await screen.findByText("Summary a2");
    expect(screen.queryByText("Nothing waiting for you.")).toBeNull();
    expect(list).toHaveBeenCalledTimes(3);
    expect(list.mock.calls[2]?.[0]).toEqual(expect.objectContaining({ cursor: "c2" }));

    fireEvent.click(button("Select all shown"));
    fireEvent.click(button("Approve selected"));
    await screen.findByText("Nothing waiting for you.");
    expect(list).toHaveBeenCalledTimes(3);
  });

  it("DEC-41 a page loaded during a batch does not bring back decided rows", async () => {
    let release: (r: ProposalsListResult) => void = () => {};
    const list = vi
      .fn<ProposalsApi["list"]>()
      .mockResolvedValueOnce(ok([proposal("d1"), proposal("d2")], "c1"))
      .mockImplementationOnce(
        () =>
          new Promise<ProposalsListResult>((resolve) => {
            release = resolve;
          }),
      );
    const decide = vi.fn(async () => decided(["d1", "done"]));
    page(client({ list, decide }));
    await screen.findByText("Summary d1");
    fireEvent.click(button("Load more"));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Summary d1" }));
    fireEvent.click(button("Approve selected"));
    await waitFor(() => expect(screen.queryByText("Summary d1")).toBeNull());

    release(ok([proposal("d1"), proposal("d3")]));
    await screen.findByText("Summary d3");
    expect(screen.queryByText("Summary d1")).toBeNull();
    expect(screen.getByText("Summary d2")).toBeTruthy();
  });

  it("CAP-94 a proposal with a removed quote shows Source removed and can be decided", async () => {
    const decide = vi.fn(async () => decided(["g1", "done"]));
    const list = vi.fn(async () =>
      ok([
        proposal("g1", { actionClass: "stage_move", sourceType: "transcript", evidenceQuote: null }),
        proposal("g2", { evidenceQuote: "Kept quote" }),
      ]),
    );
    const { container } = page(client({ list, decide }));
    await screen.findByText("Summary g1");

    expect(screen.getByText("Source removed")).toBeTruthy();
    expect(screen.getByText("Move stage")).toBeTruthy();
    expect(screen.getByText("Transcript")).toBeTruthy();
    const quotes = Array.from(container.querySelectorAll("blockquote")).map((q) => q.textContent);
    expect(quotes).toEqual(["Kept quote"]);
    expect(screen.getByText("Kept quote")).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Summary g1" }));
    fireEvent.click(button("Approve selected"));
    await waitFor(() => expect(decide).toHaveBeenCalledTimes(1));
    expect(decide).toHaveBeenCalledWith("approve", ["g1"]);
  });

  it("DEC-42 filtering hides rows and drops their selection", async () => {
    const decide = vi.fn(async () => decided(["m1", "done"]));
    const list = vi.fn(async () =>
      ok([proposal("m1", { actionClass: "merge" }), proposal("s1", { actionClass: "stage_move" })]),
    );
    page(client({ list, decide }));
    await screen.findByText("Summary m1");
    fireEvent.click(button("Select all shown"));
    expect(boxes().every((b) => b.checked)).toBe(true);

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "merge" } });
    expect(screen.queryByText("Summary s1")).toBeNull();
    expect(screen.getByText("Summary m1")).toBeTruthy();
    fireEvent.click(button("Approve selected"));
    await waitFor(() => expect(decide).toHaveBeenCalledTimes(1));
    expect(decide).toHaveBeenCalledWith("approve", ["m1"]);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("DEC-43 approve applies each outcome", async () => {
    const ids = ["r1", "r2", "r3", "r4", "r5", "r6"];
    let release: (r: ProposalsDecideResult) => void = () => {};
    const decide = vi.fn(
      () =>
        new Promise<ProposalsDecideResult>((resolve) => {
          release = resolve;
        }),
    );
    const onDecided = vi.fn();
    render(
      <InboxPage
        role="member"
        proposals={client({ list: vi.fn(async () => ok(ids.map((id) => proposal(id)))), decide })}
        onDecided={onDecided}
      />,
    );
    await screen.findByText("Summary r1");
    fireEvent.click(button("Select all shown"));
    fireEvent.click(button("Approve selected"));
    fireEvent.click(button("Approve selected"));
    expect(decide).toHaveBeenCalledTimes(1);
    expect(decide).toHaveBeenCalledWith("approve", ids);
    expect(button("Approve selected").disabled).toBe(true);
    expect(button("Reject selected").disabled).toBe(true);

    release(
      decided(
        ["r1", "done"],
        ["r2", "not_pending"],
        ["r3", "stale"],
        ["r4", "refused"],
        ["r5", "failed"],
        ["r6", "later_outcome"],
      ),
    );
    await screen.findByText("Some items were already decided.");
    expect(screen.getByText("Some items were out of date and were rejected.")).toBeTruthy();
    for (const gone of ["r1", "r2", "r3"]) expect(screen.queryByText(`Summary ${gone}`)).toBeNull();
    for (const kept of ["r4", "r5", "r6"]) expect(screen.getByText(`Summary ${kept}`)).toBeTruthy();
    expect(screen.getByText("You can't approve this action.")).toBeTruthy();
    expect(screen.getAllByText("Couldn't complete. Try again.")).toHaveLength(2);
    expect(boxes()).toHaveLength(3);
    expect(boxes().every((b) => b.checked)).toBe(true);
    expect(button("Approve selected").disabled).toBe(false);
    expect(onDecided).toHaveBeenCalledTimes(1);
  });

  it("DEC-43 reject removes the rejected rows", async () => {
    const decide = vi.fn(async () => decided(["a1", "rejected"], ["a2", "rejected"]));
    page(client({ list: vi.fn(async () => ok([proposal("a1"), proposal("a2")])), decide }));
    await screen.findByText("Summary a1");
    fireEvent.click(button("Select all shown"));
    fireEvent.click(button("Reject selected"));
    await waitFor(() => expect(screen.queryByText("Summary a1")).toBeNull());
    expect(decide).toHaveBeenCalledWith("reject", ["a1", "a2"]);
    expect(screen.queryByText("Summary a2")).toBeNull();
  });

  it("DEC-44 51 selected rows cannot be sent", async () => {
    const many = Array.from({ length: 51 }, (_, i) => proposal(`n${i}`));
    const decide = vi.fn(async () => decided());
    page(client({ list: vi.fn(async () => ok(many)), decide }));
    await screen.findByText("Summary n0");
    expect(button("Approve selected").disabled).toBe(true);

    fireEvent.click(button("Select all shown"));
    expect(boxes().filter((b) => b.checked)).toHaveLength(51);
    expect(button("Approve selected").disabled).toBe(true);
    expect(button("Reject selected").disabled).toBe(true);
    expect(screen.getByText("Select at most 50 at a time.")).toBeTruthy();
    fireEvent.click(button("Approve selected"));
    expect(decide).not.toHaveBeenCalled();

    const first = boxes()[0];
    if (!first) throw new Error("no checkbox");
    fireEvent.click(first);
    expect(button("Approve selected").disabled).toBe(false);
    expect(button("Reject selected").disabled).toBe(false);
    expect(screen.queryByText("Select at most 50 at a time.")).toBeNull();
  });

  it("DEC-45 a failed load and a failed batch change nothing on screen", async () => {
    const list = vi
      .fn<ProposalsApi["list"]>()
      .mockResolvedValueOnce({ kind: "error" })
      .mockResolvedValueOnce(ok([proposal("f1"), proposal("f2")]));
    const decide = vi.fn(async (): Promise<ProposalsDecideResult> => ({ kind: "error" }));
    page(client({ list, decide }));
    await screen.findByText("We can't load the inbox right now.");
    expect(screen.queryByText("Summary f1")).toBeNull();
    expect(screen.queryByRole("button", { name: /Approve selected|Reject selected/ })).toBeNull();

    fireEvent.click(button("Retry"));
    await screen.findByText("Summary f1");
    expect(screen.queryByText("We can't load the inbox right now.")).toBeNull();
    fireEvent.click(button("Select all shown"));
    fireEvent.click(button("Approve selected"));
    await screen.findByText("Couldn't save your decisions. Please try again.");
    expect(screen.getByText("Summary f1")).toBeTruthy();
    expect(screen.getByText("Summary f2")).toBeTruthy();
    expect(boxes().every((b) => b.checked)).toBe(true);
    expect(decide).toHaveBeenCalledTimes(1);
  });

  it("DEC-46 a viewer sees the message and no call is made", async () => {
    const proposals = client();
    page(proposals, "viewer");
    await screen.findByText("Only members and admins can review proposals.");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(proposals.list).not.toHaveBeenCalled();
    expect(proposals.decide).not.toHaveBeenCalled();
  });
});
