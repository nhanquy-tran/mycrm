import { randomUUID } from "node:crypto";
import { databaseEnabled, useDatabase } from "@mycrm/db/testing";
import { describe, expect, it } from "vitest";
import { withWorkspace } from "../workspaces";
import { removeProposalQuotes } from "./index";

const SYSTEM = { kind: "system" as const, id: null };

describe.skipIf(!databaseEnabled)("proposal quote removal (database)", () => {
  const { pool, newWorkspace: createWorkspace, addMember } = useDatabase({ workspaceName: "Proposal quotes" });

  const newWorkspace = async () => {
    const ws = await createWorkspace();
    const user = await addMember(ws, "member");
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

  const propose = (ws: string, sourceId: string, quote: string, key: string) =>
    asOwner(
      `insert into proposals (workspace_id, action_class, summary, source_type, source_id, evidence_quote, dedupe_key)
       values ($1, 'internal_write', 'Update the contact', 'message', $2, $3, $4)`,
      [ws, sourceId, quote, key],
    );

  const rowOf = async (ws: string, key: string) =>
    (
      await pool.query(
        `select status, reject_reason, evidence_quote, quote_removed_at, decided_by, decided_at
           from proposals where workspace_id = $1 and dedupe_key = $2`,
        [ws, key],
      )
    ).rows[0];

  // as mycrm_app in workspace ws; the transaction is always rolled back
  const asApp = async (ws: string, sql: string, params: unknown[]) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role mycrm_app");
      await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
      await c.query("select set_config('app.actor_kind', 'system', true)");
      await c.query(sql, params);
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  };

  it("CAP-72 a pending proposal is rejected, a decided one only loses its quote", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const m1Source = "a@x.test:msg1";
    const m1Uuid = randomUUID();
    await propose(a.ws, m1Source, "quote pending m1", "pending-m1");
    await propose(a.ws, m1Uuid, "quote approved m1", "approved-m1");
    await propose(a.ws, "a@x.test:msg2", "quote pending m2", "pending-m2");
    await propose(b.ws, m1Source, "quote pending m1 in B", "pending-m1");
    await asOwner(
      "update proposals set status = 'approved', decided_by = $2, decided_at = now() where workspace_id = $1 and dedupe_key = 'approved-m1'",
      [a.ws, a.user],
    );
    const approvedBefore = await rowOf(a.ws, "approved-m1");

    await withWorkspace(pool, a.ws, (c) => removeProposalQuotes(c, [m1Source, m1Uuid]), SYSTEM);
    const afterFirst = [await rowOf(a.ws, "pending-m1"), await rowOf(a.ws, "approved-m1")];
    await withWorkspace(pool, a.ws, (c) => removeProposalQuotes(c, [m1Source, m1Uuid]), SYSTEM);
    const afterSecond = [await rowOf(a.ws, "pending-m1"), await rowOf(a.ws, "approved-m1")];

    expect(afterFirst[0]).toMatchObject({ status: "rejected", reject_reason: "source-removed", evidence_quote: null });
    expect(afterFirst[0].quote_removed_at).not.toBeNull();
    expect(afterFirst[1]).toMatchObject({ status: "approved", evidence_quote: null, decided_by: a.user });
    expect(afterFirst[1].decided_at).toEqual(approvedBefore.decided_at);
    expect(afterFirst[1].quote_removed_at).not.toBeNull();
    expect(await rowOf(a.ws, "pending-m2")).toMatchObject({ status: "pending", evidence_quote: "quote pending m2", quote_removed_at: null });
    expect(await rowOf(b.ws, "pending-m1")).toMatchObject({ status: "pending", evidence_quote: "quote pending m1 in B", quote_removed_at: null });
    expect(afterSecond).toEqual(afterFirst); // a second run changes 0 rows: the removal times stay as they were

    const direct = [
      "update proposals set evidence_quote = 'other text' where workspace_id = $1 and dedupe_key = 'pending-m2'",
      "update proposals set evidence_quote = null, quote_removed_at = now() where workspace_id = $1 and dedupe_key = 'pending-m2'",
      `update proposals set status = 'rejected', decided_by = '${a.user}', decided_at = now(), reject_reason = 'source-removed'
        where workspace_id = $1 and dedupe_key = 'pending-m2'`,
    ];
    for (const sql of direct) await expect(asApp(a.ws, sql, [a.ws]), sql.slice(0, 60)).rejects.toThrow();
    expect(await rowOf(a.ws, "pending-m2")).toMatchObject({
      status: "pending",
      reject_reason: null,
      evidence_quote: "quote pending m2",
      quote_removed_at: null,
    });
  });
});
