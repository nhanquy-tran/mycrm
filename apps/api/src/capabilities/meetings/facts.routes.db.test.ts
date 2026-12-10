import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { callsFor, enabled, makeAi, makeProvider, useSummaryDb, type Member } from "./summary-kit.test";

type Body = Record<string, unknown>;

// positions 0..3 start at 0, 40, 80 and 120 seconds
const SEGMENTS = [
  { start: 0, speaker: "Host", text: "Thanks everyone for joining the call today" },
  { start: 40, speaker: "Ann", text: "I joined Acme last year as Operations Manager" },
  { start: 80, speaker: "Ben", text: "We need two seats to start with" },
  { start: 120, speaker: "Ann", text: "As I said, our budget is 40k and we decide in May" },
];
const GOOD = JSON.stringify({ facts: [{ contact: 0, predicate: "budget", object: "40k", segment: 3, quote: "budget is 40k", confidence: 0.9 }] });

describe.skipIf(!enabled)("transcript facts route (database)", () => {
  const kit = useSummaryDb();

  const post = (a: ReturnType<typeof kit.app>, who: Member | null, id: string) =>
    a.request(`/transcripts/${id}/facts`, { method: "POST", headers: who ? { cookie: who.cookie } : {} });
  const json = async (res: Response) => ({ status: res.status, body: (await res.json()) as Body });
  const level = (ws: string, l: "off" | "suggest" | "do_and_tell") =>
    kit.owner("insert into autonomy_settings (workspace_id, action_class, level) values ($1, 'internal_write', $2)", [ws, l]);

  /** A transcript linked to an event whose one attendee is a contact. */
  const setup = async (ws: string) => {
    const email = `ann-${randomUUID().slice(0, 8)}@acme.test`;
    const contactId = String((await kit.owner("insert into contacts (workspace_id, first_name, email) values ($1, 'Zelda', $2) returning id", [ws, email]))[0]?.id);
    const eventId = randomUUID();
    await kit.owner(
      `insert into capture_calendar_events (id, workspace_id, account_email, source_id, status, summary, starts_at, ends_at, attendees)
       values ($1, $2, 'owner@acme.test', $3, 'confirmed', 'Call', now(), now() + interval '1 hour', $4)`,
      [eventId, ws, `ev-${eventId}`, [email]],
    );
    const id = await kit.seed(ws, { segments: SEGMENTS });
    await kit.owner("update transcripts set calendar_event_id = $2 where id = $1", [id, eventId]);
    return { id, eventId, contactId };
  };
  const counts = async (ws: string) =>
    (
      await kit.owner(
        `select (select count(*)::int from proposals where workspace_id = $1) as proposals,
                (select count(*)::int from facts where workspace_id = $1) as facts,
                (select count(*)::int from field_values where workspace_id = $1) as evidence`,
        [ws],
      )
    )[0];
  const NOTHING = { proposals: 0, facts: 0, evidence: 0 };

  it("MTG-41 suggest stores a proposal and do writes facts at the minute", async () => {
    const suggest = await kit.newWorkspace();
    const direct = await kit.newWorkspace();
    await level(suggest, "suggest");
    await level(direct, "do_and_tell");
    const memberS = await kit.newMember(suggest);
    const memberD = await kit.newMember(direct);
    const s = await setup(suggest);
    const d = await setup(direct);
    const provider = makeProvider(() => GOOD);
    const a = kit.app({ ai: makeAi(provider) });

    const proposed = await json(await post(a, memberS, s.id));
    expect(proposed).toMatchObject({ status: 200, body: { status: "done", written: 0 } });
    expect(typeof proposed.body.proposalId).toBe("string");
    expect(await counts(suggest)).toEqual({ proposals: 1, facts: 0, evidence: 0 });

    const done = await json(await post(a, memberD, d.id));
    expect(done).toMatchObject({ status: 200, body: { status: "done", written: 1 } });
    expect(done.body.proposalId ?? null).toBeNull();
    expect(await counts(direct)).toEqual({ proposals: 0, facts: 1, evidence: 1 });
    const evidence = await kit.owner("select start_seconds, source_type, source_id, quote from field_values where workspace_id = $1", [direct]);
    expect(evidence).toEqual([{ start_seconds: 120, source_type: "transcript", source_id: d.id, quote: "budget is 40k" }]);
  });

  it("MTG-42 each case answers its status and writes nothing", async () => {
    const ws = await kit.newWorkspace();
    const other = await kit.newWorkspace();
    const member = await kit.newMember(ws);
    const viewer = await kit.newMember(ws, "viewer");
    const provider = makeProvider(() => GOOD);
    const a = kit.app({ ai: makeAi(provider) });
    const written: string[] = [ws, other];

    expect((await post(a, null, randomUUID())).status).toBe(401);
    expect(await json(await post(a, viewer, randomUUID()))).toMatchObject({ status: 403 });

    // a non-uuid id answers before any query: it takes the same connections as a segments route known to refuse early
    const connect = vi.spyOn(kit.pool(), "connect");
    expect((await a.request("/transcripts/abc/segments", { headers: { cookie: member.cookie } })).status).toBe(404);
    const baseline = connect.mock.calls.length;
    connect.mockClear();
    expect(await json(await post(a, member, "not-a-uuid"))).toEqual({ status: 404, body: { error: "not_found" } });
    expect(connect.mock.calls.length).toBe(baseline);
    connect.mockRestore();

    // missing, and another workspace's
    const foreign = await setup(other);
    expect(await json(await post(a, member, randomUUID()))).toEqual({ status: 404, body: { error: "not_found" } });
    expect(await json(await post(a, member, foreign.id))).toEqual({ status: 404, body: { error: "not_found" } });
    expect(callsFor(provider, foreign.id)).toBe(0);

    // the transcript is purged while the model runs
    const purged = await setup(ws);
    const purging = makeProvider(async () => {
      await kit.owner("delete from transcripts where id = $1", [purged.id]);
      return GOOD;
    });
    expect(await json(await post(kit.app({ ai: makeAi(purging) }), member, purged.id))).toEqual({ status: 404, body: { error: "not_found" } });

    // no attendee is a contact
    const lonely = await kit.seed(ws);
    expect(await json(await post(a, member, lonely))).toEqual({ status: 200, body: { status: "no_contacts" } });
    expect(callsFor(provider, lonely)).toBe(0);

    // the event is purged after the contacts were read (its delete trigger is off, so the transcript stays)
    const noEvent = await setup(ws);
    const losing = makeProvider(async () => {
      const c = await kit.pool().connect();
      try {
        await c.query("begin");
        await c.query("select set_config('app.actor_kind', 'system', true)");
        await c.query("set local session_replication_role = replica");
        await c.query("delete from capture_calendar_events where id = $1", [noEvent.eventId]);
        await c.query("commit");
      } finally {
        await c.query("rollback").catch(() => undefined);
        c.release();
      }
      return GOOD;
    });
    expect(await json(await post(kit.app({ ai: makeAi(losing) }), member, noEvent.id))).toEqual({ status: 200, body: { status: "no_contacts" } });

    // the contact is purged while the model runs
    const noContact = await setup(ws);
    const forgetting = makeProvider(async () => {
      await kit.owner("delete from contacts where id = $1", [noContact.contactId]);
      return GOOD;
    });
    expect(await json(await post(kit.app({ ai: makeAi(forgetting) }), member, noContact.id))).toEqual({ status: 200, body: { status: "no_contacts" } });

    // admission refuses
    const refused = await kit.newWorkspace();
    written.push(refused);
    await level(refused, "off");
    const memberR = await kit.newMember(refused);
    const r = await setup(refused);
    const refusedCalls = makeProvider(() => GOOD);
    expect(await json(await post(kit.app({ ai: makeAi(refusedCalls) }), memberR, r.id))).toEqual({ status: 403, body: { error: "not_admitted" } });
    expect(refusedCalls.requests).toHaveLength(0);

    // a model skip code and invalid output are 200 skipped, never 503
    const skipped = await setup(ws);
    expect(await json(await post(kit.app({ ai: makeAi(makeProvider(() => GOOD), { open: false }) }), member, skipped.id))).toEqual({
      status: 200,
      body: { status: "skipped", code: "budget_unavailable" },
    });
    expect(await json(await post(kit.app({ ai: makeAi(makeProvider(() => "not json {")) }), member, skipped.id))).toEqual({
      status: 200,
      body: { status: "skipped", code: "invalid_output" },
    });

    // a provider failure
    const failing = await setup(ws);
    expect(await json(await post(kit.app({ ai: makeAi(makeProvider(() => new Error("provider down"))) }), member, failing.id))).toEqual({
      status: 503,
      body: { error: "unavailable" },
    });

    for (const w of written) expect(await counts(w)).toEqual(NOTHING);
  });

  it("MTG-44 pending blocks, reject unblocks, concurrent runs make one", async () => {
    const ws = await kit.newWorkspace();
    await level(ws, "suggest");
    const member = await kit.newMember(ws);
    const t = await setup(ws);
    const provider = makeProvider(() => GOOD);
    const a = kit.app({ ai: makeAi(provider) });

    const first = await json(await post(a, member, t.id));
    expect(first).toMatchObject({ status: 200, body: { status: "done", written: 0 } });
    const proposalId = String(first.body.proposalId);
    const again = await json(await post(a, member, t.id));
    expect(again).toMatchObject({ status: 200, body: { status: "pending_exists", proposalId } });
    expect(callsFor(provider, t.id)).toBe(1);

    const rejected = await a.request(`/proposals/${proposalId}/reject`, { method: "POST", headers: { cookie: member.cookie, "content-type": "application/json" } });
    expect(rejected.status).toBe(200);
    const next = await json(await post(a, member, t.id));
    expect(next).toMatchObject({ status: 200, body: { status: "done" } });
    expect(next.body.proposalId).not.toBe(proposalId);
    expect(callsFor(provider, t.id)).toBe(2);
    expect(await kit.owner("select count(*)::int as n from proposals where workspace_id = $1 and source_id = $2", [ws, t.id])).toEqual([{ n: 2 }]);

    // two first runs at once on another transcript leave one proposal
    const race = await setup(ws);
    const pair = await Promise.all([post(a, member, race.id), post(a, member, race.id)].map(async (p) => json(await p)));
    for (const r of pair) expect(r.status).toBe(200);
    expect(await kit.owner("select count(*)::int as n from proposals where workspace_id = $1 and source_id = $2", [ws, race.id])).toEqual([{ n: 1 }]);
  });
});
