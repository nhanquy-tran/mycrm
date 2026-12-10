import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withWorkspace } from "../workspaces";
import { removeProposalPayloads } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const SYSTEM = { kind: "system" as const, id: null };
const codeOf = (e: unknown) => (e as { code?: string } | null)?.code;

describe.skipIf(!enabled)("proposal payload removal (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Proposal payloads')", [ws]);
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, user]);
    return { ws, user };
  };

  // owner-side write as the system so the audit trigger accepts it
  const asOwner = async (sql: string, params: unknown[]) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      await c.query(sql, params);
      await c.query("commit");
    } catch (err) {
      await c.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  };

  const factsPayload = (quote: string) => ({ kind: "memory.facts", facts: [{ predicate: "job title", object: "Buyer", quote }] });

  const propose = (ws: string, sourceId: string, payload: unknown, key: string) =>
    asOwner(
      `insert into proposals (workspace_id, action_class, payload, summary, source_type, source_id, evidence_quote, dedupe_key)
       values ($1, 'internal_write', $2::jsonb, 'Update the contact', 'message', $3, 'evidence text', $4)`,
      [ws, JSON.stringify(payload), sourceId, key],
    );

  const rowOf = async (ws: string, key: string) =>
    (
      await pool.query(
        `select status, reject_reason, payload, decided_by, decided_at, to_jsonb(p)::text as everything
           from proposals p where workspace_id = $1 and dedupe_key = $2`,
        [ws, key],
      )
    ).rows[0];

  // as mycrm_app in workspace ws (or none); the transaction is always rolled back
  const asApp = async <T>(ws: string | null, run: (c: pg.PoolClient) => Promise<T>): Promise<T> => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role mycrm_app");
      if (ws) await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
      await c.query("select set_config('app.actor_kind', 'system', true)");
      return await run(c);
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  };

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.query("delete from users where id = any($1)", [users]);
    await pool.end();
  });

  it("CAP-80 payloads are scrubbed in every status and only pending rows are rejected", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const m1Source = "a@x.test:msg1";
    const m1Uuid = randomUUID();
    const m2Source = "a@x.test:msg2";
    const secret = `secret-${randomUUID()}`;

    await propose(a.ws, m1Source, factsPayload(`${secret} pending`), "pending-m1");
    await propose(a.ws, m1Uuid, factsPayload(`${secret} done`), "done-m1");
    await propose(
      a.ws,
      m2Source,
      {
        kind: "custom_field_backfill",
        items: [
          { sourceId: m2Source, quote: `${secret} first`, value: "x" },
          { sourceId: m1Source, quote: `${secret} second`, value: "y" },
        ],
      },
      "approved-backfill",
    );
    await propose(a.ws, m2Source, factsPayload(`${secret} m2`), "pending-m2");
    await propose(b.ws, m1Source, factsPayload(`${secret} in B`), "pending-m1");
    await asOwner(
      "update proposals set status = 'approved', decided_by = $2, decided_at = now() where workspace_id = $1 and dedupe_key in ('done-m1', 'approved-backfill')",
      [a.ws, a.user],
    );
    await asOwner("update proposals set status = 'done' where workspace_id = $1 and dedupe_key = 'done-m1'", [a.ws]);
    const doneBefore = await rowOf(a.ws, "done-m1");
    const approvedBefore = await rowOf(a.ws, "approved-backfill");
    const m2Before = await rowOf(a.ws, "pending-m2");
    const bBefore = await rowOf(b.ws, "pending-m1");

    const keys = [m1Source, m1Uuid];
    await withWorkspace(pool, a.ws, (c) => removeProposalPayloads(c, keys), SYSTEM);
    const afterFirst = [await rowOf(a.ws, "pending-m1"), await rowOf(a.ws, "done-m1"), await rowOf(a.ws, "approved-backfill")];
    const second = await withWorkspace(pool, a.ws, (c) => removeProposalPayloads(c, keys), SYSTEM);
    const afterSecond = [await rowOf(a.ws, "pending-m1"), await rowOf(a.ws, "done-m1"), await rowOf(a.ws, "approved-backfill")];
    const unset = await asApp(null, (c) => removeProposalPayloads(c, keys));
    const empty = await withWorkspace(pool, a.ws, (c) => removeProposalPayloads(c, []), SYSTEM);

    expect(afterFirst[0].payload).toEqual({ kind: "memory.facts", sourceRemoved: true });
    expect(afterFirst[1].payload).toEqual({ kind: "memory.facts", sourceRemoved: true });
    expect(afterFirst[2].payload).toEqual({ kind: "custom_field_backfill", sourceRemoved: true });
    for (const r of afterFirst) expect(JSON.stringify(r.payload)).not.toContain(secret);
    expect(afterFirst[0]).toMatchObject({ status: "rejected", reject_reason: "source-removed", decided_by: null });
    expect(afterFirst[0].decided_at).not.toBeNull();
    expect(afterFirst[1]).toMatchObject({ status: "done", reject_reason: null, decided_by: a.user });
    expect(afterFirst[1].decided_at).toEqual(doneBefore.decided_at);
    expect(afterFirst[2]).toMatchObject({ status: "approved", reject_reason: null, decided_by: a.user });
    expect(afterFirst[2].decided_at).toEqual(approvedBefore.decided_at);

    expect(await rowOf(a.ws, "pending-m2")).toEqual(m2Before);
    expect(await rowOf(b.ws, "pending-m1")).toEqual(bBefore);
    expect(afterSecond).toEqual(afterFirst); // the second run changes 0 rows
    expect(second).toBe(0);
    expect(unset).toBe(0);
    expect(empty).toBe(0);
  });

  it("CAP-81 direct payload edits and a wrong tombstone are refused", async () => {
    const a = await newWorkspace();
    await propose(a.ws, "a@x.test:msg1", factsPayload("quote kept"), "pending");
    const before = await rowOf(a.ws, "pending");
    const where = "where workspace_id = $1 and dedupe_key = 'pending'";

    const asAppCode = (payload: unknown) =>
      asApp(a.ws, (c) => c.query(`update proposals set payload = $2::jsonb ${where}`, [a.ws, JSON.stringify(payload)])).then(() => null, codeOf);
    const asOwnerCode = (payload: unknown) =>
      asOwner(`update proposals set payload = $2::jsonb ${where}`, [a.ws, JSON.stringify(payload)]).then(() => null, codeOf);

    expect(await asAppCode({ kind: "memory.facts", facts: [{ quote: "new text" }] })).toBe("42501");
    expect(await asAppCode({ kind: "memory.facts", sourceRemoved: true })).toBe("42501");
    expect(await asOwnerCode({ kind: "memory.facts", facts: [{ quote: "other text" }] })).toBe("23514");
    expect(await asOwnerCode({ kind: "custom_field_backfill", sourceRemoved: true })).toBe("23514");

    expect(await rowOf(a.ws, "pending")).toEqual(before);

    // the one exception: a non-app role may write the tombstone of the row's own kind
    await propose(a.ws, "a@x.test:msg9", factsPayload("quote scrubbed"), "scrubbed");
    await asOwner("update proposals set payload = $2::jsonb where workspace_id = $1 and dedupe_key = 'scrubbed'", [
      a.ws,
      JSON.stringify({ kind: "memory.facts", sourceRemoved: true }),
    ]);
    expect((await rowOf(a.ws, "scrubbed")).payload).toEqual({ kind: "memory.facts", sourceRemoved: true });
  });

  it("CAP-84 a removal during an approval scrubs the result", async () => {
    const a = await newWorkspace();
    const quote = `racing quote ${randomUUID()}`;
    const source = "a@x.test:msg1";
    await propose(a.ws, source, factsPayload(quote), "racing");

    const approver = await pool.connect();
    try {
      await approver.query("begin");
      await approver.query("select set_config('app.actor_kind', 'system', true)");
      await approver.query("select id from proposals where workspace_id = $1 and dedupe_key = 'racing' for update", [a.ws]);

      let finished = false;
      const removal = withWorkspace(pool, a.ws, (c) => removeProposalPayloads(c, [source]), SYSTEM).finally(() => {
        finished = true;
      });
      removal.catch(() => undefined); // a failure is reported by the await below, not as an unhandled rejection
      await new Promise((r) => setTimeout(r, 400));
      expect(finished, "the removal waits for the row lock").toBe(false);

      await approver.query(
        "update proposals set status = 'approved', decided_by = $2, decided_at = now() where workspace_id = $1 and dedupe_key = 'racing'",
        [a.ws, a.user],
      );
      await approver.query("update proposals set status = 'done' where workspace_id = $1 and dedupe_key = 'racing'", [a.ws]);
      await approver.query("commit");
      await removal;
    } finally {
      await approver.query("rollback").catch(() => undefined);
      approver.release();
    }

    const row = await rowOf(a.ws, "racing");
    expect(row).toMatchObject({ status: "done", reject_reason: null, decided_by: a.user });
    expect(row.payload).toEqual({ kind: "memory.facts", sourceRemoved: true });
    expect(row.everything).not.toContain(quote);
  });
});
