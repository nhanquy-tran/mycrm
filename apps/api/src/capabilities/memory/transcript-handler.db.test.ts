import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createProposal } from "../decisions";
import { withWorkspace } from "../workspaces";
import { extractTranscriptFacts } from "./index";
import { enabled, makeAi, makeProvider } from "./extract-kit.test";
import { BUDGET, reply, useTranscriptDb, type Seg } from "./transcript-kit.test";

// "Right, so " is 10 characters and "budget is 4k" is 12; the whole segment is longer than 200
const LONG = `Right, so budget is 4k ${"and then we kept talking about the rest of the plan ".repeat(5)}`;
const SEGMENTS: Seg[] = [
  { start: 0, speaker: "Host", text: "Hello everyone" },
  { start: 30, speaker: "Ben", text: "Short remark" },
  { start: 75.6, speaker: "Ann", text: LONG },
];
const NAME = "public.meetings_read_cited_segments";
const FN = `${NAME}(uuid, integer[])`;
const CALL = `select * from ${NAME}($1, $2::int[])`;

describe.skipIf(!enabled)("memory transcript handler (database)", () => {
  const kit = useTranscriptDb();

  const propose = (ws: string, user: string, transcriptId: string, contactId: string, over: { quoteStart?: number; startSeconds?: number } = {}) =>
    withWorkspace(
      kit.pool(),
      ws,
      (c) =>
        createProposal(c, {
          actionClass: "internal_write",
          payload: {
            kind: "memory.transcript_facts",
            transcriptId,
            validFrom: new Date(Date.now() - 3_600_000).toISOString(),
            model: "fake-small",
            facts: [
              {
                contactId,
                predicate: "budget",
                object: "4k",
                confidence: 0.9,
                position: 2,
                startSeconds: over.startSeconds ?? 75,
                quoteStart: over.quoteStart ?? 10,
                quoteLength: 12,
              },
            ],
          },
          summary: "1 facts about a contact from a meeting",
          sourceType: "transcript",
          sourceId: transcriptId,
          evidenceQuote: "budget is 4k",
          dedupeKey: `test:${randomUUID()}`,
        }),
      { kind: "person", id: user },
    );

  const prepare = async (over: { quoteStart?: number; startSeconds?: number } = {}) => {
    const ws = await kit.newWorkspace();
    const member = await kit.member(ws);
    const made = await kit.setup(ws, { segments: SEGMENTS });
    const contactId = made.contacts[0] ?? "";
    const proposal = await propose(ws, member.user, made.id, contactId, over);
    return { ws, member, contactId, transcriptId: made.id, proposalId: proposal.id };
  };
  const written = async (ws: string) => ({ facts: await kit.count("facts", ws), evidence: await kit.count("field_values", ws) });

  it("MTG-46 approval writes evidence with the quote and the minute", async () => {
    const t = await prepare();

    const res = await kit.decide(kit.app(), t.member, t.proposalId, "approve");

    expect(res).toEqual({ status: 200, body: { id: t.proposalId, status: "done" } });
    const active = await kit.activeFacts(t.ws, t.contactId);
    expect(active.map((f) => [f.predicate, f.object, f.source])).toEqual([["budget", "4k", "ai"]]);
    const evidence = await kit.rows("select quote, start_seconds, source_type, source_id, task, model from field_values where id = $1", [active[0]?.evidence_id]);
    // floor(75.6) = 75; the quote is the 12 characters at offset 10 of segment 2
    expect(evidence).toEqual([{ quote: LONG.slice(10, 22), start_seconds: 75, source_type: "transcript", source_id: t.transcriptId, task: "memory.extract_transcript", model: "fake-small" }]);
    expect(LONG.slice(10, 22)).toBe("budget is 4k");

    // the cited segments are read through a locking function: a delete of the transcript waits for the approval transaction
    const other = await prepare();
    await kit.asApp(other.ws, async (c) => {
      await c.query("select set_config('app.actor_kind', 'person', true)");
      const rows = (await c.query(CALL, [other.transcriptId, [2]])).rows as Record<string, unknown>[];
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ position: 2, text: LONG });
      expect(Object.values(rows[0] ?? {})).toContain(75.6);

      const deleter = await kit.pool().connect();
      try {
        await deleter.query("begin");
        await deleter.query("select set_config('app.actor_kind', 'system', true)");
        await deleter.query("set local lock_timeout = '300ms'");
        const code = await deleter.query("delete from transcripts where id = $1", [other.transcriptId]).then(
          () => undefined,
          (e: { code?: string }) => e.code,
        );
        expect(code).toBe("55P03"); // lock_not_available: the share lock is held
      } finally {
        await deleter.query("rollback").catch(() => undefined);
        deleter.release();
      }
    });
  });

  it("MTG-47 a deleted transcript leaves the proposal undone and memory unchanged", async () => {
    const stale = async (t: Awaited<ReturnType<typeof prepare>>) => {
      const before = await written(t.ws);
      const res = await kit.decide(kit.app(), t.member, t.proposalId, "approve");
      expect(res).toEqual({ status: 409, body: { error: "stale", reason: "source-removed" } });
      const row = (await kit.proposals(t.ws)).find((p) => p.id === t.proposalId);
      expect(row).toMatchObject({ status: "rejected", reject_reason: "source-removed" });
      expect(await written(t.ws)).toEqual(before);
      expect(before).toEqual({ facts: 0, evidence: 0 });
    };

    // the transcript is gone but its delete trigger did not reject the proposal (as in a race)
    const gone = await prepare();
    const c = await kit.pool().connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      await c.query("set local session_replication_role = replica");
      await c.query("delete from transcript_segments where transcript_id = $1", [gone.transcriptId]);
      await c.query("delete from transcripts where id = $1", [gone.transcriptId]);
      await c.query("commit");
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
    expect((await kit.proposals(gone.ws))[0]?.status).toBe("pending");
    await stale(gone);

    const changed = await prepare();
    await kit.owner("update transcript_segments set text = 'Something else was said here' where transcript_id = $1 and position = 2", [changed.transcriptId]);
    await stale(changed);

    const moved = await prepare();
    await kit.owner("update transcript_segments set start_seconds = 200 where transcript_id = $1 and position = 2", [moved.transcriptId]);
    await stale(moved);

    const short = await prepare({ quoteStart: 900 }); // offset past the end of the segment
    await stale(short);

    // a contact that is gone is skipped without an error
    const noContact = await prepare();
    await kit.owner("delete from contacts where id = $1", [noContact.contactId]);
    const res = await kit.decide(kit.app(), noContact.member, noContact.proposalId, "approve");
    expect(res).toEqual({ status: 200, body: { id: noContact.proposalId, status: "done" } });
    expect(await written(noContact.ws)).toEqual({ facts: 0, evidence: 0 });
  });

  it("MTG-65 another workspace's transcript and no workspace give nothing", async () => {
    const a = await kit.newWorkspace();
    const memberA = await kit.member(a);
    const contactA = await kit.named(a, `a-${randomUUID().slice(0, 8)}@acme.test`, "Ann");
    const b = await kit.newWorkspace();
    const theirs = await kit.setup(b, { segments: SEGMENTS });
    const provider = makeProvider(() => reply(BUDGET));

    // extraction in A on B's transcript id, and in a workspace that does not exist
    const lent = await extractTranscriptFacts(kit.pool(), makeAi(provider), { workspaceId: a, transcriptId: theirs.id, userId: memberA.user });
    const nowhere = await extractTranscriptFacts(kit.pool(), makeAi(provider), { workspaceId: randomUUID(), transcriptId: theirs.id, userId: memberA.user });
    expect(lent).toEqual({ status: "not_found" });
    expect(nowhere).toEqual({ status: "not_found" });
    expect(provider.requests).toHaveLength(0);

    // a proposal of A that cites B's transcript is stale and writes nothing
    const proposal = await propose(a, memberA.user, theirs.id, contactA);
    const res = await kit.decide(kit.app(), memberA, proposal.id, "approve");
    expect(res).toEqual({ status: 409, body: { error: "stale", reason: "source-removed" } });
    for (const ws of [a, b]) expect(await written(ws)).toEqual({ facts: 0, evidence: 0 });
    expect((await kit.proposals(a))[0]).toMatchObject({ status: "rejected", reject_reason: "source-removed" });

    // the function reads only the workspace it is run for
    const call = CALL;
    await kit.asApp(null, async (c) => {
      expect((await c.query(call, [theirs.id, [0, 1, 2]])).rows).toEqual([]);
    });
    await kit.asApp(a, async (c) => {
      expect((await c.query(call, [theirs.id, [0, 1, 2]])).rows).toEqual([]);
    });
    await kit.asApp(b, async (c) => {
      expect((await c.query(call, [theirs.id, [0, 1, 2]])).rows).toHaveLength(3);
    });

    // not executable by public, executable by the app role
    const acl = await kit.rows(
      `select (p.proacl is not null and not exists (select 1 from aclexplode(p.proacl) x where x.grantee = 0)) as no_public,
              has_function_privilege('mycrm_app', p.oid, 'execute') as app_role
         from pg_proc p where p.oid = '${FN}'::regprocedure`,
    );
    expect(acl).toEqual([{ no_public: true, app_role: true }]);

    // an owner without bypass raises 42501
    const role = `nobypass_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const c = await kit.pool().connect();
    try {
      await c.query("begin");
      await c.query(`create role ${role} nosuperuser nobypassrls`);
      await c.query(`grant create on schema public to ${role}`);
      await c.query(`alter function ${FN} owner to ${role}`);
      await c.query("set local role mycrm_app");
      await c.query("select set_config('app.workspace_id', $1, true)", [b]);
      const code = await c.query(call, [theirs.id, [0]]).then(
        () => undefined,
        (e: { code?: string }) => e.code,
      );
      expect(code).toBe("42501");
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  });
});
