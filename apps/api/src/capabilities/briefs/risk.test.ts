import { describe, expect, it } from "vitest";
import { evaluateRisk, type RiskInput } from "./index";

const NOW = new Date("2026-12-09T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();

let seq = 0;
const id = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

// a healthy deal: edited and noted 2 days ago, nothing overdue
const deal = (over: Partial<RiskInput> = {}): RiskInput => ({
  id: id(),
  name: "Kitchen refit",
  stageName: "Quote",
  companyName: "Acme Ltd",
  amount: "1200.00",
  contactEmail: null,
  createdAt: ago(60),
  updatedAt: ago(2),
  lastNoteAt: ago(2),
  lastCompletedTaskAt: null,
  overdueTaskCount: 0,
  lastMailAt: null,
  lastMeetingAt: null,
  ...over,
});

describe("evaluateRisk", () => {
  it("BRF-02 a deal with no activity and no contact uses its creation date", () => {
    // created 30 days ago > 14; updated 1 day ago so stage_stale does not apply
    const quiet = deal({ createdAt: ago(30), updatedAt: ago(1), lastNoteAt: null });
    const [risk, ...rest] = evaluateRisk([quiet], NOW);
    expect(rest).toEqual([]);
    expect(risk?.id).toBe(quiet.id);
    expect(risk?.reasons).toEqual(["no_activity"]);
    expect(risk?.lastActivity).toBeNull();

    // created 10 days ago is still inside the 14-day window
    expect(evaluateRisk([deal({ createdAt: ago(10), updatedAt: ago(1), lastNoteAt: null })], NOW)).toEqual([]);

    // note 20d, completed task 18d, mail 16d, meeting 15d: all older than 14, the meeting is the newest
    const old = deal({ lastNoteAt: ago(20), lastCompletedTaskAt: ago(18), lastMailAt: ago(16), lastMeetingAt: ago(15) });
    expect(evaluateRisk([old], NOW)[0]?.lastActivity).toEqual({ kind: "meeting", at: ago(15) });
    // a mail 13 days ago clears it
    expect(evaluateRisk([{ ...old, lastMailAt: ago(13) }], NOW)).toEqual([]);
  });

  it("BRF-03 a stale deal is flagged and an edited one is not", () => {
    // A: updated 25 days ago > 21; B: updated 5 days ago; both noted 2 days ago
    const a = deal({ updatedAt: ago(25) });
    const b = deal({ updatedAt: ago(5) });
    const out = evaluateRisk([a, b], NOW);
    expect(out.map((d) => d.id)).toEqual([a.id]);
    expect(out[0]?.reasons).toEqual(["stage_stale"]);
    expect(out[0]?.lastActivity?.kind).toBe("note");
  });

  it("BRF-05 ranking and cap", () => {
    // 24 deals with only no_activity (old note 20..43 days) and one with three reasons
    const many = Array.from({ length: 24 }, (_, i) => deal({ lastNoteAt: ago(20 + i) }));
    const triple = deal({ updatedAt: ago(30), lastNoteAt: ago(20), overdueTaskCount: 2 });
    const out = evaluateRisk([...many, triple], NOW);

    expect(out).toHaveLength(20);
    expect(out[0]?.id).toBe(triple.id);
    expect([...(out[0]?.reasons ?? [])].sort()).toEqual(["no_activity", "overdue_tasks", "stage_stale"]);

    // the rest have one reason each, oldest last activity first (43 days ago is the oldest)
    const rest = out.slice(1);
    expect(rest.every((d) => d.reasons.length === 1)).toBe(true);
    const times = rest.map((d) => Date.parse(d.lastActivity?.at ?? ""));
    expect(times).toEqual([...times].sort((x, y) => x - y));
    expect(rest[0]?.id).toBe(many[23]?.id);
  });

});
