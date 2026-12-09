import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TimelineEntryView } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { mountTimeline, type TimelineCursor, type TimelineSources } from "./timeline";

const WS = randomUUID();
const CONTACT = randomUUID();

const sourceId = (e: TimelineEntryView): string => e.id.slice(e.kind.length + 1);

// descending key (at, kind, id): at and kind as strings, a change id numerically, other ids as text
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
const mail = (id: string, at: string): TimelineEntryView => ({
  kind: "mail",
  id: `mail:${id}`,
  at,
  sender: "ann@acme.test",
  subject: "Hello",
  snippet: "Hi there",
});
const note = (id: string, at: string): TimelineEntryView => ({ kind: "note", id: `note:${id}`, at, body: `body ${id}` });
const change = (id: string, at: string): TimelineEntryView => ({
  kind: "change",
  id: `change:${id}`,
  at,
  operation: "update",
  changedColumns: ["title"],
  actorKind: "person",
  actorId: null,
});
const meeting = (id: string, at: string): TimelineEntryView => ({
  kind: "meeting",
  id: `meeting:${id}`,
  at,
  summary: `Meeting ${id}`,
  startsAt: at,
  endsAt: at,
  allDay: false,
});

function appWith(data: {
  mail?: TimelineEntryView[];
  meetings?: TimelineEntryView[];
  notes?: TimelineEntryView[];
  changes?: TimelineEntryView[];
  meetingsError?: Error;
}): Hono<AppEnv> {
  const sources: TimelineSources = {
    async loadRecord() {
      return { emails: ["ann@acme.test"] };
    },
    async mail(_ws, _addresses, before, limit) {
      return page(data.mail ?? [], before, limit);
    },
    async meetings(_ws, _match, before, limit) {
      if (data.meetingsError) throw data.meetingsError;
      return page(data.meetings ?? [], before, limit);
    },
    async notes(_ws, _kind, _id, before, limit) {
      return page(data.notes ?? [], before, limit);
    },
    async changes(_ws, _kind, _id, before, limit) {
      return page(data.changes ?? [], before, limit);
    },
  };
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("session", { sessionId: randomUUID(), userId: randomUUID(), workspaceId: WS, role: "member" });
    await next();
  });
  mountTimeline(app, sources);
  return app;
}

describe("record timeline with meetings (stubbed sources)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("REC-75 paging across four kinds with equal times", async () => {
    const app = appWith({
      mail: [mail("m1", T(7)), mail("m2", T(4))],
      meetings: [meeting("mt1", T(6)), meeting("mt2", T(3))],
      notes: [note("n1", T(5)), note("n2", T(3))],
      changes: [change("9", T(3)), change("8", T(2))],
    });
    // at T3 the descending kind order is note, meeting, change; the page boundary falls inside that tie
    const expected = ["mail:m1", "meeting:mt1", "note:n1", "mail:m2", "note:n2", "meeting:mt2", "change:9", "change:8"];
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const url: string = `/records/contacts/${CONTACT}/timeline?limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const res = await app.request(url);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { entries: TimelineEntryView[]; next: string | null };
      seen.push(...body.entries.map((e) => e.id));
      cursor = body.next;
      pages += 1;
    } while (cursor && pages < 10);
    expect(seen).toEqual(expected);
    expect(pages).toBe(3);
  });

  it("REC-76 a throwing meetings source answers 503", async () => {
    const logs = [
      vi.spyOn(console, "error").mockImplementation(() => undefined),
      vi.spyOn(console, "warn").mockImplementation(() => undefined),
      vi.spyOn(console, "log").mockImplementation(() => undefined),
    ];
    const app = appWith({
      mail: [mail("m1", T(1))],
      notes: [note("n1", T(2))],
      changes: [change("1", T(3))],
      meetingsError: new Error("read failed for Board strategy secret with zed@acme.test"),
    });
    const res = await app.request(`/records/contacts/${CONTACT}/timeline`);
    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ error: "unavailable" });
    expect(body).not.toHaveProperty("entries");
    const logged = JSON.stringify(logs.flatMap((spy) => spy.mock.calls.map((args) => args.map(String))));
    expect(logged).not.toContain("Board strategy secret");
    expect(logged).not.toContain("zed@acme.test");
  });
});
