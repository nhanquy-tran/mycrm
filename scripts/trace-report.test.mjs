import { describe, expect, it } from "vitest";
import { analyse, render } from "./trace-report.mjs";

const map = { features: [{ id: "F-05", code: "EVD", stories: [{ id: "US-0501", status: "planned" }] }] };
const spec = { capability: "evidence", text: "### Requirement: EVD-01 Values carry evidence\n### Requirement: EVD-02 People win\n" };

describe("trace analysis", () => {
  it("links requirements to features by code and to tests by name", () => {
    const r = analyse({ map, specs: [spec], changes: [], tests: [{ file: "a.test.ts", text: "it('EVD-01 stores the quote')" }] });
    expect(r.reqs[0]).toMatchObject({ id: "EVD-01", feature: "F-05", tests: ["a.test.ts"] });
    expect(r.problems).toEqual(["requirement EVD-02 has no test that names it"]);
  });
  it("does not count EVD-010 as a test for EVD-01", () => {
    const r = analyse({ map, specs: [{ capability: "evidence", text: "### Requirement: EVD-01 x\n" }], changes: [], tests: [{ file: "b.test.ts", text: "EVD-010" }] });
    expect(r.reqs[0].tests).toEqual([]);
  });
  it("flags changes without a story or with an unknown story", () => {
    const r = analyse({ map, specs: [], changes: [{ name: "c1", text: "no story" }, { name: "c2", text: "Story: US-9999" }], tests: [] });
    expect(r.problems).toEqual(["change c1 names no story (US-nnss) in proposal.md", "change c2 names US-9999, which is not in the feature map"]);
  });
  it("renders the story table with its spec changes", () => {
    const md = render(analyse({ map, specs: [], changes: [{ name: "us-0501-ledger", text: "Story: US-0501" }], tests: [] }));
    expect(md).toContain("| F-05 | US-0501 | planned | us-0501-ledger |");
  });
});
