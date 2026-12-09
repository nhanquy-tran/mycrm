import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type { Actor } from "@mycrm/shared";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withAppRole, withWorkspace } from "../workspaces";
import { memoryTx, pgMemoryStore } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

type Row = Record<string, unknown>;
type NewFact = {
  predicate: string;
  object: string;
  source?: "person" | "ai";
  from: string;
  to?: string;
  evidenceId?: string;
};

const day = (iso: string) => new Date(`${iso}T00:00:00Z`).getTime();

describe.skipIf(!enabled)("memory move contact facts (database)", () => {
  let pool: pg.Pool;
  const actor = (): Actor => ({ kind: "person", id: randomUUID() });

  beforeAll(() => {
    pool = createPool(url as string);
  });
  afterAll(async () => {
    await pool?.end();
  });

  const newWorkspace = async () => {
    const ws = randomUUID();
    await pool.query("insert into workspaces (id, name) values ($1, 'Move')", [ws]);
    return ws;
  };
  const contact = async (ws: string) =>
    String((await pool.query("insert into contacts (workspace_id, first_name) values ($1, 'Ada') returning id", [ws])).rows[0].id);
  const evidence = async (ws: string, recordId: string) =>
    String(
      (
        await pool.query(
          `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
           values ($1, 'contacts', $2, 'email', 'v', 'message', 'm1', 'q', 'test-model', 'extract', 0.8) returning id`,
          [ws, recordId],
        )
      ).rows[0].id,
    );
  // retired facts (with `to`) get retired_at = to
  const fact = async (ws: string, subject: string, f: NewFact): Promise<string> =>
    String(
      (
        await pool.query(
          `insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, valid_to, retired_at, source, evidence_id)
           values ($1, 'contacts', $2, $3, $4, $5, $6, $6, $7, $8) returning id`,
          [ws, subject, f.predicate, f.object, `${f.from}T00:00:00Z`, f.to ? `${f.to}T00:00:00Z` : null, f.source ?? "person", f.evidenceId ?? null],
        )
      ).rows[0].id,
    );
  const factsOf = async (subject: string): Promise<Row[]> =>
    (await pool.query("select * from facts where subject_id = $1 order by valid_from, id", [subject])).rows;
  const byPredicate = async (subject: string, predicate: string): Promise<Row[]> =>
    (await factsOf(subject)).filter((r) => r.predicate === predicate);
  const current = (rows: Row[]) => rows.filter((r) => r.retired_at === null);
  const move = (ws: string, from: string, to: string) =>
    withWorkspace(pool, ws, (tx) => memoryTx(tx).moveContactFacts(from, to), actor());
  const codeOf = async (p: Promise<unknown>) => {
    try {
      await p;
      return undefined;
    } catch (e) {
      return (e as { code?: string }).code;
    }
  };
  const time = (r: Row | undefined, col: string) => (r?.[col] instanceof Date ? (r[col] as Date).getTime() : null);

  // runs sql as mycrm_app in one rolled-back transaction; ws null leaves the tenant unset
  const asApp = async (ws: string | null, sql: string, params: unknown[] = []) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role mycrm_app");
      if (ws) await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
      await c.query("select set_config('app.actor_kind', 'person', true)");
      await c.query("select set_config('app.actor_id', $1, true)", [randomUUID()]);
      const res = await c.query(sql, params);
      return { rows: res.rows as Row[], count: res.rowCount ?? 0 };
    } catch (e) {
      return { rows: [] as Row[], count: 0, code: (e as { code?: string }).code };
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  };

  it("MEM-60 the subject_id grant is the only new write right", async () => {
    const ws = await newWorkspace();
    const other = await newWorkspace();
    const a = await contact(ws);
    const b = await contact(ws);
    const id = await fact(ws, a, { predicate: "hobby", object: "Sailing", from: "2024-01-01" });

    // the update and its audit row are read in the same transaction, then rolled back
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role mycrm_app");
      await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
      await c.query("select set_config('app.actor_kind', 'person', true)");
      await c.query("select set_config('app.actor_id', $1, true)", [randomUUID()]);
      const upd = await c.query("update facts set subject_id = $1 where id = $2", [b, id]);
      expect(upd.rowCount).toBe(1);
      const audit = (
        await c.query(
          "select changed_columns::text as cols, to_jsonb(audit_events)::text as whole from audit_events where workspace_id = $1 and table_name = 'facts' and operation = 'update' and row_id = $2",
          [ws, id],
        )
      ).rows as { cols: string; whole: string }[];
      expect(audit).toHaveLength(1);
      expect(audit[0]?.cols).toContain("subject_id");
      expect(audit[0]?.whole).not.toContain("Sailing");
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }

    const evId = await evidence(ws, a);
    for (const sql of [
      "update facts set workspace_id = $2 where id = $1",
      "update facts set object = 'x' where id = $1",
      "update facts set source = 'ai' where id = $1",
      "update facts set evidence_id = $2 where id = $1",
      "update facts set subject_type = 'deals' where id = $1",
      "update facts set predicate = 'x' where id = $1",
    ]) {
      const params = sql.includes("$2") ? [id, sql.includes("workspace_id") ? other : evId] : [id];
      const res = await asApp(ws, sql, params);
      expect(res.code, sql).toBe("42501");
    }
    expect((await asApp(ws, "delete from facts where id = $1", [id])).code).toBe("42501");
    // RLS: workspace B sees nothing to update
    expect((await asApp(other, "update facts set subject_id = $1 where id = $2", [b, id])).count).toBe(0);
    expect((await factsOf(a)).map((r) => r.id)).toEqual([id]);
  });

  it("MEM-62 the newer of two person facts stays current", async () => {
    for (const [kFrom, dFrom] of [
      ["2024-01-01", "2024-03-01"],
      ["2024-03-01", "2024-01-01"],
    ] as const) {
      const ws = await newWorkspace();
      const k = await contact(ws);
      const d = await contact(ws);
      const kId = await fact(ws, k, { predicate: "title", object: "CEO", from: kFrom });
      const dId = await fact(ws, d, { predicate: "title", object: "Founder", from: dFrom });

      await move(ws, d, k);

      const rows = await byPredicate(k, "title");
      expect(rows).toHaveLength(2);
      expect(current(rows)).toHaveLength(1);
      expect(await factsOf(d)).toHaveLength(0);
      // winner is the later valid_from; the loser's valid_to is the winner's valid_from (1 Mar in both fixtures)
      const winner = dFrom > kFrom ? dId : kId;
      const loser = dFrom > kFrom ? kId : dId;
      expect(current(rows)[0]?.id).toBe(winner);
      const retired = rows.find((r) => r.id === loser);
      expect(time(retired, "valid_to")).toBe(day("2024-03-01"));
      expect(retired?.retired_at).not.toBeNull();
      expect(retired?.subject_id).toBe(k);
    }
  });

  it("MEM-62 a moved person fact retires the kept contact's newer AI fact", async () => {
    const ws = await newWorkspace();
    const k = await contact(ws);
    const d = await contact(ws);
    const ev = await evidence(ws, k);
    const cto = await fact(ws, k, { predicate: "title", object: "CTO", from: "2024-03-01", source: "ai", evidenceId: ev });
    const owner = await fact(ws, d, { predicate: "title", object: "Owner", from: "2024-01-01" });

    await move(ws, d, k);

    const rows = await byPredicate(k, "title");
    expect(current(rows).map((r) => r.id)).toEqual([owner]);
    const retired = rows.find((r) => r.id === cto);
    // the AI fact's valid_to is its own valid_from: greatest(1 Mar, 1 Jan) = 1 Mar
    expect(time(retired, "valid_to")).toBe(day("2024-03-01"));
    expect(time(retired, "valid_from")).toBe(day("2024-03-01"));
    expect(retired?.retired_at).not.toBeNull();
    expect((await pool.query("select 1 from field_values where id = $1", [ev])).rowCount).toBe(1);
  });

  it("MEM-62 equal objects leave one current fact and keep both rows", async () => {
    const ws = await newWorkspace();
    const k = await contact(ws);
    const d = await contact(ws);
    const kId = await fact(ws, k, { predicate: "city", object: "Oslo", from: "2024-01-01" });
    const dId = await fact(ws, d, { predicate: "city", object: "Oslo", from: "2024-02-01" });

    await move(ws, d, k);

    const rows = await byPredicate(k, "city");
    expect(rows.map((r) => r.id).sort()).toEqual([kId, dId].sort());
    expect(current(rows).map((r) => r.id)).toEqual([dId]);
    expect(time(rows.find((r) => r.id === kId), "valid_to")).toBe(day("2024-02-01"));
    expect((await pool.query("select count(*)::int as n from facts where workspace_id = $1 and source = 'person'", [ws])).rows[0].n).toBe(2);
  });

  it("MEM-63 an as-of query on K returns D's moved history", async () => {
    const ws = await newWorkspace();
    const k = await contact(ws);
    const d = await contact(ws);
    await fact(ws, d, { predicate: "stage", object: "Lead", from: "2024-01-01", to: "2024-03-01" });
    await fact(ws, d, { predicate: "stage", object: "Customer", from: "2024-03-01" });
    await fact(ws, k, { predicate: "city", object: "Oslo", from: "2024-01-01" });

    await move(ws, d, k);

    const store = pgMemoryStore(pool);
    const objects = async (asOf: string) =>
      (await store.listFactsAsOf(ws, { subjectType: "contacts", subjectId: k, asOf })).map((f) => f.object).sort();
    expect(await objects("2024-02-01T00:00:00Z")).toEqual(["Lead", "Oslo"]);
    expect(await objects("2024-04-01T00:00:00Z")).toEqual(["Customer", "Oslo"]);
  });

  it("MEM-64 same ids, a bad id and an unknown contact change nothing", async () => {
    const ws = await newWorkspace();
    const k = await contact(ws);
    await fact(ws, k, { predicate: "title", object: "CEO", from: "2024-01-01" });
    const before = await factsOf(k);

    expect(await codeOf(move(ws, k, k))).toBe("invalid_fact");
    expect(await codeOf(move(ws, "not-a-uuid", k))).toBe("invalid_fact");
    expect(await codeOf(move(ws, k, randomUUID()))).toBe("subject_not_found");

    expect(await factsOf(k)).toEqual(before);
  });

  it("MEM-67 another workspace and no tenant move nothing", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const k = await contact(a);
    const d = await contact(a);
    const aFact = await fact(a, d, { predicate: "hobby", object: "Sailing", from: "2024-01-01" });
    const bFact = await fact(b, d, { predicate: "hobby", object: "Chess", from: "2024-01-01" });
    const bBefore = await factsOf(d).then((rows) => rows.filter((r) => r.workspace_id === b));

    expect(await codeOf(move(b, d, k))).toBe("subject_not_found");
    expect(await codeOf(withAppRole(pool, (tx) => memoryTx(tx).moveContactFacts(d, k), actor()))).toBe("subject_not_found");
    expect((await factsOf(d)).map((r) => r.id).sort()).toEqual([aFact, bFact].sort());

    await move(a, d, k);

    expect((await factsOf(k)).map((r) => r.id)).toEqual([aFact]);
    const bAfter = await factsOf(d);
    expect(bAfter).toEqual(bBefore);
    expect(bAfter.map((r) => r.id)).toEqual([bFact]);
  });
});
