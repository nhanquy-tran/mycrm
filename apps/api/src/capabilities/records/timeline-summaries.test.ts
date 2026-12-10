import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TimelineEntryView } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { mountTimeline, type EventSummaryLookup, type TimelineCursor, type TimelineSources } from "./timeline";

const WS = randomUUID();
const CONTACT = randomUUID();

const sourceId = (e: TimelineEntryView): string => e.id.slice(e.kind.length + 1);

function compare(a: { at: string; kind: string; id: string }, b: { at: string; kind: string; id: string }): number {
  if (a.at !== b.at) return a.at < b.at ? -1 : 1;
  if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
  if (a.kind === "change") return Number(a.id) - Number(b.id);
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

const keyOf = (e: TimelineEntryView) => ({ at: e.at, kind: e.kind, id: sourceId(e) });

function page(all: TimelineEntryView[], before: TimelineCursor | null, limit: number): TimelineEntryView[] {
  return all
    .filter((e) => (before ? compare(keyOf(e), before) < 0 : true))
    .sort((a, b) => compare(keyOf(b), keyOf(a)))
    .slice(0, limit);
}

const T = (s: number) => `2026-01-01T10:00:0${s}.000000`;
const mail = (id: string, at: string): TimelineEntryView => ({ kind: "mail", id: `mail:${id}`, at, sender: "ann@acme.test", subject: "Hello", snippet: "Hi" });
const note = (id: string, at: string): TimelineEntryView => ({ kind: "note", id: `note:${id}`, at, body: `body ${id}` });
const meeting = (id: string, at: string): TimelineEntryView => ({
  kind: "meeting",
  id: `meeting:${id}`,
  at,
  summary: `Meeting ${id}`,
  startsAt: at,
  endsAt: at,
  allDay: false,
});

type Found = Awaited<ReturnType<EventSummaryLookup>>;
const summaryFor = (id: string): Found extends Map<string, infer V> ? V : never => ({
  transcriptId: `tr-${id}`,
  pointCount: 5,
  points: [1, 2, 3].map((i) => ({ text: `${id} point ${i}`, cites: [i * 10] })),
});

function appWith(data: { mail?: TimelineEntryView[]; meetings?: TimelineEntryView[]; notes?: TimelineEntryView[] }, lookup: EventSummaryLookup): Hono<AppEnv> {
  const sources: TimelineSources = {
    async loadRecord() {
      return { emails: ["ann@acme.test"] };
    },
    async mail(_ws, _a, before, limit) {
      return page(data.mail ?? [], before, limit);
    },
    async meetings(_ws, _m, before, limit) {
      return page(data.meetings ?? [], before, limit);
    },
    async notes(_ws, _k, _id, before, limit) {
      return page(data.notes ?? [], before, limit);
    },
    async changes() {
      return [];
    },
  };
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("session", { sessionId: randomUUID(), userId: randomUUID(), workspaceId: WS, role: "member" });
    await next();
  });
  mountTimeline(app, sources, lookup);
  return app;
}

describe("record timeline summaries (stubbed sources)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("MTG-59 one lookup per page and the same paging as before", async () => {
    const calls: string[][] = [];
    const lookup: EventSummaryLookup = async (ws, ids) => {
      expect(ws).toBe(WS);
      calls.push([...ids].sort());
      return new Map(ids.filter((id) => id !== "mt3").map((id) => [id, summaryFor(id)]));
    };
    // 8 entries; mt1 shares T5 with n1 and mt2 shares T3 with n2; mt3 has no summary
    const app = appWith(
      {
        mail: [mail("m1", T(7)), mail("m2", T(1))],
        meetings: [meeting("mt1", T(5)), meeting("mt2", T(3)), meeting("mt3", T(2))],
        notes: [note("n1", T(5)), note("n2", T(3)), note("n3", T(0))],
      },
      lookup,
    );
    // order (REC-75): m1 T7, n1 T5 (note > meeting), mt1 T5, n2 T3, mt2 T3, mt3 T2, m2 T1, n3 T0
    const expected = ["mail:m1", "note:n1", "meeting:mt1", "note:n2", "meeting:mt2", "meeting:mt3", "mail:m2", "note:n3"];
    const seen: TimelineEntryView[] = [];
    const perPage: string[][] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const url: string = `/records/contacts/${CONTACT}/timeline?limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const before = calls.length;
      const res = await app.request(url);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { entries: TimelineEntryView[]; next: string | null };
      perPage.push(body.entries.filter((e) => e.kind === "meeting").map(sourceId).sort());
      expect(calls.length - before).toBe(perPage[perPage.length - 1]?.length ? 1 : 0);
      seen.push(...body.entries);
      cursor = body.next;
      pages += 1;
    } while (cursor && pages < 10);
    expect(seen.map((e) => e.id)).toEqual(expected);
    expect(pages).toBe(3);
    // pages: [m1 n1 mt1], [n2 mt2 mt3], [m2 n3] - the last has no meeting, so no call
    expect(calls).toEqual([["mt1"], ["mt2", "mt3"]]);
    expect(perPage).toEqual([["mt1"], ["mt2", "mt3"], []]);
    for (const e of seen) {
      if (e.kind !== "meeting") expect(e).not.toHaveProperty("points");
      else if (sourceId(e) === "mt3") expect(e).not.toHaveProperty("transcriptId");
      else expect(e).toMatchObject({ transcriptId: `tr-${sourceId(e)}`, pointCount: 5, points: summaryFor(sourceId(e)).points });
    }
  });

  it("MTG-60 a throwing lookup answers 503", async () => {
    const logs = [
      vi.spyOn(console, "error").mockImplementation(() => undefined),
      vi.spyOn(console, "warn").mockImplementation(() => undefined),
      vi.spyOn(console, "log").mockImplementation(() => undefined),
    ];
    const lookup: EventSummaryLookup = async () => {
      throw new Error("lookup failed: Budget agreed marker phrase zed@acme.test");
    };
    const app = appWith({ meetings: [meeting("mt1", T(1))], mail: [mail("m1", T(2))] }, lookup);
    const res = await app.request(`/records/contacts/${CONTACT}/timeline`);
    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ error: "unavailable" });
    expect(body).not.toHaveProperty("entries");
    const logged = JSON.stringify(logs.flatMap((spy) => spy.mock.calls.map((args) => args.map(String))));
    expect(logged).not.toContain("marker phrase");
    expect(logged).not.toContain("zed@acme.test");
  });
});
