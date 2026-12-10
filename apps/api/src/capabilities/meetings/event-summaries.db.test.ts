import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { listEventSummaries } from "./index";
import { enabled, useSummaryDb } from "./summary-kit.test";

describe.skipIf(!enabled)("event summaries (database)", () => {
  const kit = useSummaryDb();

  const seedEvent = async (ws: string): Promise<string> => {
    const id = randomUUID();
    await kit.pool().query(
      `insert into capture_calendar_events (id, workspace_id, account_email, source_id, status, summary, all_day, starts_at, ends_at, attendees)
       values ($1, $2, 'me@x.test', $3, 'confirmed', 'Sync', false, now(), now() + interval '1 hour', '{ann@acme.test}')`,
      [id, ws, randomUUID()],
    );
    return id;
  };

  const link = async (ws: string, transcriptId: string, eventId: string, ageMinutes: number) => {
    await kit.owner("update transcripts set calendar_event_id = $1, created_at = now() - make_interval(mins => $2::int) where id = $3 and workspace_id = $4", [
      eventId,
      ageMinutes,
      transcriptId,
      ws,
    ]);
  };

  it("MTG-57 the newest good summary wins and others are skipped", async () => {
    const a = await kit.newWorkspace();
    const b = await kit.newWorkspace();
    const points = [1, 2, 3, 4].map((i) => ({ text: `Point ${i}`, cites: [0, 65] }));

    const eventOne = await seedEvent(a);
    const older = await kit.seed(a);
    const newer = await kit.seed(a);
    await link(a, older, eventOne, 60);
    await link(a, newer, eventOne, 10);
    await kit.seedSummary(a, older, { status: "done", points });
    await kit.seedSummary(a, newer, { status: "held", reason: "no_support" });

    const eventTwo = await seedEvent(a);
    const empty = await kit.seed(a);
    await link(a, empty, eventTwo, 5);
    await kit.seedSummary(a, empty, { status: "done", points: [] });

    const eventB = await seedEvent(b);
    const tb = await kit.seed(b);
    await link(b, tb, eventB, 5);
    await kit.seedSummary(b, tb, { status: "done", points: [{ text: "B point", cites: [0] }] });

    const asA = await listEventSummaries(kit.pool(), a, [eventOne, eventTwo]);
    // event one: older done transcript (the newer one is held); event two: 0 points, so nothing
    expect([...asA.keys()]).toEqual([eventOne]);
    expect(asA.get(eventOne)).toEqual({ transcriptId: older, pointCount: 4, points });

    expect((await listEventSummaries(kit.pool(), a, [eventB])).size).toBe(0);
    expect((await listEventSummaries(kit.pool(), "00000000-0000-0000-0000-000000000000", [eventOne])).size).toBe(0);
    expect((await listEventSummaries(kit.pool(), a, [])).size).toBe(0);
  }, 30_000);
});
