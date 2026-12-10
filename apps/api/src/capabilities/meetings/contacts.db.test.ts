import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { transcriptContacts } from "../memory";
import { enabled, useSummaryDb } from "./summary-kit.test";

describe.skipIf(!enabled)("transcript contacts (database)", () => {
  const kit = useSummaryDb();

  it("MTG-40 only matching attendees become contacts", async () => {
    const ws = await kit.newWorkspace();
    const other = await kit.newWorkspace();
    const eventId = randomUUID();
    await kit.owner(
      `insert into capture_calendar_events (id, workspace_id, account_email, source_id, status, summary, starts_at, ends_at, attendees)
       values ($1, $2, 'owner@acme.test', $3, 'confirmed', 'Call', now(), now() + interval '1 hour', $4)`,
      [eventId, ws, `ev-${eventId}`, ["Ann@Acme.test", "zed@other.test"]],
    );
    const insert = (workspace: string, email: string, first: string) =>
      kit.owner("insert into contacts (workspace_id, first_name, email) values ($1, $2, $3) returning id", [workspace, first, email]);
    const ann = String((await insert(ws, "ann@acme.test", "Ann"))[0]?.id);
    await insert(ws, "bob@acme.test", "Bob"); // not an attendee
    await insert(other, "zed@other.test", "Zed"); // an attendee's address, but another workspace's contact
    const linked = await kit.seed(ws);
    await kit.owner("update transcripts set calendar_event_id = $2 where id = $1", [linked, eventId]);
    const bare = await kit.seed(ws);

    const withEvent = await transcriptContacts(kit.pool(), ws, linked);
    const withoutEvent = await transcriptContacts(kit.pool(), ws, bare);

    expect(withEvent.map((c) => c.id)).toEqual([ann]);
    expect(withEvent[0]?.name).toContain("Ann");
    expect(withoutEvent).toEqual([]);
  });
});
