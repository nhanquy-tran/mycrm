import { describe, expect, it } from "vitest";
import { syncCalendar } from "./index";

type CaptureSyncStore = Parameters<typeof syncCalendar>[0]["store"];

type Stored = { sourceId: string; status: string; attendees?: string[] };

function fakeStore() {
  const events: Stored[] = [];
  const cursors: string[] = [];
  const store = {
    async getCursor() {
      return null;
    },
    async setCursor(_ws: string, _acct: string, _channel: string, cursor: string | null) {
      if (cursor) cursors.push(cursor);
    },
    async upsertCalendarEvent(_ws: string, _acct: string, event: Stored) {
      events.push(event);
    },
    async insertHeldItem() {
      return undefined;
    },
  } as unknown as CaptureSyncStore;
  return { store, events, cursors };
}

const pageFetch = (items: unknown[]): typeof fetch =>
  (async () =>
    new Response(JSON.stringify({ items, nextSyncToken: "tok-1" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;

const when = (day: string) => ({ start: { dateTime: `${day}T09:00:00Z` }, end: { dateTime: `${day}T10:00:00Z` } });
const target = { workspaceId: "11111111-1111-4111-8111-111111111111", accountEmail: "me@x.test" };

describe("calendar sync stores attendee addresses", () => {
  it("REC-70 attendee and organizer addresses are stored normalised", async () => {
    const { store, events } = fakeStore();
    const items = [
      {
        id: "ev1",
        status: "confirmed",
        summary: "Kickoff",
        ...when("2026-12-10"),
        attendees: [{ email: " Ann@Acme.test " }, { email: "ann@acme.test" }, { email: "bob@acme.test" }, { email: "   " }, {}],
        organizer: { email: "carol@acme.test" },
      },
    ];
    await syncCalendar({ store, fetch: pageFetch(items) }, target, "token");
    const stored = events.find((e) => e.sourceId === "ev1");
    // three distinct addresses: ann (trimmed, lowercased, de-duplicated), bob, carol (organizer); blanks dropped
    expect([...(stored?.attendees ?? [])].sort()).toEqual(["ann@acme.test", "bob@acme.test", "carol@acme.test"]);

    const many = {
      id: "ev2",
      status: "confirmed",
      ...when("2026-12-11"),
      attendees: Array.from({ length: 250 }, (_, i) => ({ email: `p${i}@acme.test` })),
    };
    const second = fakeStore();
    await syncCalendar({ store: second.store, fetch: pageFetch([many]) }, target, "token");
    // at most 200 addresses are kept
    expect(second.events[0]?.attendees).toHaveLength(200);
  });

  it("REC-70 missing, malformed and cancelled events store an empty list", async () => {
    const { store, events, cursors } = fakeStore();
    const items = [
      { id: "none", status: "confirmed", ...when("2026-12-10") },
      { id: "string", status: "confirmed", ...when("2026-12-11"), attendees: "ann@acme.test" },
      { id: "gone", status: "cancelled", attendees: [{ email: "ann@acme.test" }] },
    ];
    await syncCalendar({ store, fetch: pageFetch(items) }, target, "token");
    expect(events.map((e) => e.sourceId).sort()).toEqual(["gone", "none", "string"]);
    for (const e of events) expect(e.attendees, e.sourceId).toEqual([]);
    expect(cursors).toEqual(["tok-1"]);
  });
});
