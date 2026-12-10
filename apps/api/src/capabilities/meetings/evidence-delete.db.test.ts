import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

type Row = Record<string, unknown>;
type Q = (sql: string, params?: unknown[]) => Promise<Row[]>;
interface Tx {
  ws: string;
  actor: string;
  owner: Q;
  app: Q;
  appCode: (sql: string, params?: unknown[]) => Promise<string | undefined>;
  ownerCode: (sql: string, params?: unknown[]) => Promise<string | undefined>;
}

const SECRET = "secret quote text";

describe.skipIf(!enabled)("transcript quotes are deleted with the transcript (database)", () => {
  let pool: pg.Pool;

  beforeAll(() => {
    pool = createPool(url as string);
  });
  afterAll(async () => {
    await pool?.end();
  });

  // every scenario runs in one transaction that is always rolled back; the app role is the person actor
  const inTx = async (fn: (t: Tx) => Promise<void>) => {
    const c = await pool.connect();
    const ws = randomUUID();
    const actor = randomUUID();
    try {
      await c.query("begin");
      await c.query("insert into workspaces (id, name) values ($1, 'TranscriptEvidence')", [ws]);
      await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
      await c.query("select set_config('app.actor_kind', 'person', true)");
      await c.query("select set_config('app.actor_id', $1, true)", [actor]);
      const owner: Q = async (sql, params = []) => {
        await c.query("reset role");
        return (await c.query(sql, params)).rows;
      };
      const app: Q = async (sql, params = []) => {
        await c.query("set local role mycrm_app");
        return (await c.query(sql, params)).rows;
      };
      const appCode = async (sql: string, params: unknown[] = []) => {
        await c.query("savepoint s");
        try {
          await app(sql, params);
          await c.query("release savepoint s");
          return undefined;
        } catch (e) {
          await c.query("rollback to savepoint s");
          await c.query("reset role");
          return (e as { code?: string }).code;
        }
      };
      const ownerCode = async (sql: string, params: unknown[] = []) => {
        await c.query("savepoint o");
        try {
          await owner(sql, params);
          await c.query("release savepoint o");
          return undefined;
        } catch (e) {
          await c.query("rollback to savepoint o");
          return (e as { code?: string }).code;
        }
      };
      await fn({ ws, actor, owner, app, appCode, ownerCode });
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  };

  const transcript = async (t: Tx, ws = t.ws, text = "Hello"): Promise<string> => {
    const id = String(
      (await t.owner("insert into transcripts (workspace_id, title, format, skipped_count) values ($1, 'Kickoff', 'vtt', 0) returning id", [ws]))[0]?.id,
    );
    await t.owner(
      "insert into transcript_segments (workspace_id, transcript_id, position, speaker, start_seconds, text) values ($1, $2, 0, 'Ana', 0, $3)",
      [ws, id, text],
    );
    return id;
  };
  // proposals are inserted pending; an approved one is decided by a user afterwards
  const proposal = async (t: Tx, ws: string, sourceType: string, sourceId: string, status: string, quote: string, payload: unknown) => {
    const id = String(
      (
        await t.owner(
          `insert into proposals (workspace_id, action_class, payload, summary, source_type, source_id, evidence_quote)
           values ($1, 'internal_write', $2::jsonb, 'Remember facts', $3, $4, $5) returning id`,
          [ws, JSON.stringify(payload), sourceType, sourceId, quote],
        )
      )[0]?.id,
    );
    if (status === "approved") {
      const user = randomUUID();
      await t.owner("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
      await t.owner("update proposals set status = 'approved', decided_by = $2, decided_at = now() where id = $1", [id, user]);
    }
    return id;
  };
  const factsPayload = (transcriptId: string) => ({ kind: "memory.facts", facts: [{ transcriptId, startSeconds: 0, field: "title" }] });
  const proposalRow = async (t: Tx, id: string) =>
    (await t.owner("select status, reject_reason, evidence_quote, quote_removed_at, payload from proposals where id = $1", [id]))[0] as Row;
  const fieldValue = (t: Tx, ws: string, sourceType: string, sourceId: string) =>
    t.owner(
      `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
       values ($1, 'contacts', $2, 'title', 'CTO', $3, $4, $5, 'test-model', 'extract', 0.8)`,
      [ws, randomUUID(), sourceType, sourceId, SECRET],
    );
  const reviewItem = (t: Tx, sourceId: string) =>
    t.owner(
      `insert into review_items (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
       values ($1, 'contacts', $2, 'title', 'CTO', 'transcript', $3, $4, 'test-model', 'extract', 0.5)`,
      [t.ws, randomUUID(), sourceId, SECRET],
    );
  const n = async (t: Tx, sql: string, params: unknown[]) => Number((await t.owner(sql, params))[0]?.n);
  const quotes = async (t: Tx, table: "field_values" | "review_items", sourceId: string, ws = t.ws) =>
    n(t, `select count(*)::int as n from ${table} where workspace_id = $1 and source_id = $2`, [ws, sourceId]);

  it("MTG-21 deleting a transcript removes only its quotes and audits them", async () => {
    await inTx(async (t) => {
      const other = randomUUID();
      await t.owner("insert into workspaces (id, name) values ($1, 'TranscriptEvidenceB')", [other]);
      const t1 = await transcript(t);
      const t2 = await transcript(t);
      await fieldValue(t, t.ws, "transcript", t1);
      await reviewItem(t, t1);
      await fieldValue(t, t.ws, "transcript", t2);
      await reviewItem(t, t2);
      // a message source whose id equals T1's id, and another workspace's row with T1's id
      await fieldValue(t, t.ws, "message", t1);
      await fieldValue(t, other, "transcript", t1);
      const auditBefore = await n(
        t,
        "select count(*)::int as n from audit_events where workspace_id = $1 and table_name in ('field_values', 'review_items') and operation = 'delete'",
        [t.ws],
      );

      await t.app("delete from transcripts where id = $1", [t1]);

      expect(await t.owner("select id from transcripts where id = $1", [t1])).toEqual([]);
      expect(await n(t, "select count(*)::int as n from transcript_segments where transcript_id = $1", [t1])).toBe(0);
      // T1: one field_values and one review_items row of type transcript removed; the message-source row stays
      expect(await n(t, "select count(*)::int as n from field_values where workspace_id = $1 and source_id = $2 and source_type = 'transcript'", [t.ws, t1])).toBe(0);
      expect(await quotes(t, "review_items", t1)).toBe(0);
      expect(await n(t, "select count(*)::int as n from field_values where workspace_id = $1 and source_id = $2 and source_type = 'message'", [t.ws, t1])).toBe(1);
      expect(await quotes(t, "field_values", t1, other)).toBe(1);
      expect(await quotes(t, "field_values", t2)).toBe(1);
      expect(await quotes(t, "review_items", t2)).toBe(1);

      const audits = await t.owner(
        `select actor_kind, actor_id::text as actor_id, table_name from audit_events
          where workspace_id = $1 and table_name in ('field_values', 'review_items') and operation = 'delete'`,
        [t.ws],
      );
      expect(audits.length - auditBefore).toBe(2);
      expect(audits.map((r) => r.table_name).sort()).toEqual(["field_values", "review_items"]);
      for (const r of audits) {
        expect(r.actor_kind).toBe("person");
        expect(r.actor_id).toBe(t.actor);
        expect(JSON.stringify(r)).not.toContain(SECRET);
      }

      expect(await t.appCode("delete from field_values")).toBe("42501");
      expect(await t.appCode("delete from review_items")).toBe("42501");
    });
  });

  it("MTG-21 a failing evidence delete keeps the transcript and its quotes", async () => {
    await inTx(async (t) => {
      const id = await transcript(t);
      await fieldValue(t, t.ws, "transcript", id);
      await reviewItem(t, id);
      await t.owner(
        `create function public.refuse_quote_delete() returns trigger language plpgsql as $$ begin raise exception 'quote delete refused'; end $$`,
      );
      await t.owner("create trigger refuse_quote_delete before delete on field_values for each row execute function public.refuse_quote_delete()");

      expect(await t.appCode("delete from transcripts where id = $1", [id])).toBeDefined();

      expect(await n(t, "select count(*)::int as n from transcripts where id = $1", [id])).toBe(1);
      expect(await n(t, "select count(*)::int as n from transcript_segments where transcript_id = $1", [id])).toBe(1);
      expect(await quotes(t, "field_values", id)).toBe(1);
      expect(await quotes(t, "review_items", id)).toBe(1);
    });
  });

  it("MTG-45 pending proposals are rejected, decided ones lose their quote, and no transcript text remains", async () => {
    await inTx(async (t) => {
      const other = randomUUID();
      await t.owner("insert into workspaces (id, name) values ($1, 'TranscriptProposalsB')", [other]);
      const t1 = await transcript(t, t.ws, "alpha budget secret");
      const t2 = await transcript(t, t.ws, "beta unrelated words");
      const pending = await proposal(t, t.ws, "transcript", t1, "pending", "alpha budget secret", factsPayload(t1));
      const approved = await proposal(t, t.ws, "transcript", t1, "approved", "alpha budget secret", factsPayload(t1));
      const message = await proposal(t, t.ws, "message", t1, "pending", "mail quote", { kind: "note" });
      const foreign = await proposal(t, other, "transcript", t1, "pending", "alpha budget secret", factsPayload(t1));
      const messageBefore = await proposalRow(t, message);
      const foreignBefore = await proposalRow(t, foreign);

      expect(await t.appCode("delete from transcripts where id = $1", [t1])).toBeUndefined();
      expect(await t.appCode("delete from transcripts where id = $1", [t2])).toBeUndefined();

      const p = await proposalRow(t, pending);
      expect(p.status).toBe("rejected");
      expect(p.reject_reason).toBe("source-removed");
      const a = await proposalRow(t, approved);
      expect(a.status).toBe("approved");
      for (const r of [p, a]) {
        expect(r.evidence_quote).toBeNull();
        expect(r.quote_removed_at).not.toBeNull();
        expect(JSON.stringify(r)).not.toContain("alpha budget secret");
      }
      expect(await proposalRow(t, message)).toEqual(messageBefore);
      expect(await proposalRow(t, foreign)).toEqual(foreignBefore);

      const audits = await t.owner("select * from audit_events where workspace_id = $1 and table_name = 'proposals'", [t.ws]);
      expect(JSON.stringify(audits)).not.toContain("alpha budget secret");

      const code = await t.ownerCode(`update proposals set payload = '{"kind":"memory.facts","facts":[]}'::jsonb where id = $1`, [approved]);
      expect(code).toBe("23514");
    });
  });

  it("MTG-45 a function owner without bypass keeps the transcript and its quotes", async () => {
    await inTx(async (t) => {
      const id = await transcript(t, t.ws, "alpha budget secret");
      await fieldValue(t, t.ws, "transcript", id);
      const pending = await proposal(t, t.ws, "transcript", id, "pending", "alpha budget secret", factsPayload(id));
      const role = `nobypass_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      await t.owner(`create role ${role} nosuperuser nobypassrls`);
      await t.owner(`grant create on schema public to ${role}`);
      await t.owner(`alter function public.decisions_remove_transcript_proposal_quotes() owner to ${role}`);

      expect(await t.appCode("delete from transcripts where id = $1", [id])).toBe("42501");

      expect(await n(t, "select count(*)::int as n from transcripts where id = $1", [id])).toBe(1);
      expect(await n(t, "select count(*)::int as n from transcript_segments where transcript_id = $1", [id])).toBe(1);
      expect(await quotes(t, "field_values", id)).toBe(1);
      const p = await proposalRow(t, pending);
      expect(p.status).toBe("pending");
      expect(p.evidence_quote).toBe("alpha budget secret");
      expect(p.quote_removed_at).toBeNull();
    });
  });
});
