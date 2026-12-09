import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { checkAuditCoverage } from "../audit";
import { pgEvidenceStore, type EvidenceInput } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const COLS = ["quote", "model", "task", "confidence", "source_type", "source_id"] as const;

describe.skipIf(!enabled)("review queue (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Review')", [ws]);
    return ws;
  };

  const complete: Record<string, unknown> = {
    record_table: "contacts",
    field: "email",
    value: "ada@example.com",
    source_type: "message",
    source_id: "msg-1",
    quote: "secret quote text",
    model: "test-model",
    task: "extract-contact",
    confidence: 0.5,
  };

  const ownerInsert = (ws: string, recordId: string, over: Record<string, unknown> = {}) => {
    const row: Record<string, unknown> = { ...complete, workspace_id: ws, record_id: recordId, ...over };
    const keys = Object.keys(row).filter((k) => !(over[k] === null && (COLS as readonly string[]).includes(k)));
    const placeholders = keys.map((_, i) => "$" + String(i + 1)).join(", ");
    return pool.query(
      "insert into review_items (" + keys.join(", ") + ") values (" + placeholders + ")",
      keys.map((k) => row[k]),
    );
  };
  const codeOf = async (p: Promise<unknown>) => {
    try {
      await p;
      return undefined;
    } catch (e) {
      return (e as { code?: string }).code;
    }
  };
  const count = async (ws: string, table = "review_items") =>
    Number((await pool.query(`select count(*)::int as n from ${table} where workspace_id = $1`, [ws])).rows[0].n);

  // runs sql as mycrm_app in its own rolled-back transaction; ws null means no workspace set
  const asApp = async (ws: string | null, sql: string, params: unknown[] = []) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role mycrm_app");
      if (ws) await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
      await c.query("select set_config('app.actor_kind', 'system', true)");
      const r = await c.query(sql, params);
      await c.query("rollback");
      return { rows: r.rows as Record<string, unknown>[], code: undefined as string | undefined };
    } catch (e) {
      await c.query("rollback").catch(() => undefined);
      return { rows: [], code: (e as { code?: string }).code };
    } finally {
      c.release();
    }
  };

  const input = (recordId: string, over: Record<string, unknown> = {}): EvidenceInput =>
    ({
      recordTable: "contacts",
      recordId,
      field: "email",
      value: "ada@example.com",
      sourceType: "message",
      sourceId: "msg-1",
      quote: "reach me at ada@example.com",
      model: "test-model",
      task: "extract-contact",
      confidence: 0.5,
      ...over,
    }) as EvidenceInput;

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.end();
  });

  it("EVD-40 migration creates review_items with forced RLS, grants and the audit trigger", async () => {
    const t = (
      await pool.query(
        "select relrowsecurity, relforcerowsecurity from pg_class where relnamespace = 'public'::regnamespace and relname = 'review_items'",
      )
    ).rows;
    expect(t).toHaveLength(1);
    expect(t[0].relrowsecurity).toBe(true);
    expect(t[0].relforcerowsecurity).toBe(true);
    const priv = async (p: string) =>
      (await pool.query("select has_table_privilege('mycrm_app', 'review_items', $1) as ok", [p])).rows[0].ok;
    expect(await priv("select")).toBe(true);
    expect(await priv("insert")).toBe(true);
    expect(await priv("update")).toBe(false);
    expect(await priv("delete")).toBe(false);
    const missing = await checkAuditCoverage(pool);
    expect(missing.filter((m) => /review_items/.test(m))).toEqual([]);
  });

  it("EVD-41 an incomplete or out-of-range review row fails", async () => {
    const ws = await newWorkspace();
    const recordId = randomUUID();
    for (const col of COLS) {
      expect(await codeOf(ownerInsert(ws, recordId, { [col]: null })), col).toBe("23502");
    }
    expect(await codeOf(ownerInsert(ws, recordId, { confidence: 1.5 }))).toBe("23514");
    expect(await codeOf(ownerInsert(ws, recordId))).toBeUndefined();
    expect(await count(ws)).toBe(1);
  });

  it("EVD-44 two concurrent identical queue calls leave one row", async () => {
    const ws = await newWorkspace();
    const store = pgEvidenceStore(pool);
    const recordId = randomUUID();
    const results = await Promise.all([
      store.recordValue(ws, input(recordId, { confidence: 0.3 })),
      store.recordValue(ws, input(recordId, { confidence: 0.3 })),
    ]);
    expect(results.every((r) => r.outcome === "queued")).toBe(true);
    expect(results.filter((r) => !r.duplicate)).toHaveLength(1);
    expect(await count(ws)).toBe(1);
    expect(await count(ws, "field_values")).toBe(0);
  });

  it("EVD-46 another workspace and no workspace see nothing", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    await ownerInsert(a, randomUUID());
    await ownerInsert(a, randomUUID(), { source_id: "msg-2" });
    await ownerInsert(b, randomUUID());
    const own = await asApp(a, "select workspace_id from review_items");
    expect(own.rows).toHaveLength(2);
    expect(own.rows.every((r) => r.workspace_id === a)).toBe(true);
    const cross = await asApp(
      a,
      `insert into review_items (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
       values ($1, 'contacts', $2, 'email', 'x', 'message', 'm', 'q', 'm', 't', 0.5)`,
      [b, randomUUID()],
    );
    expect(cross.code).toBe("42501");
    const none = await asApp(null, "select 1 from review_items");
    expect(none.code).toBeUndefined();
    expect(none.rows).toHaveLength(0);
  });

  it("EVD-47 the app role cannot update or delete a review item", async () => {
    const ws = await newWorkspace();
    await ownerInsert(ws, randomUUID());
    expect((await asApp(ws, "update review_items set value = 'changed'")).code).toBe("42501");
    expect((await asApp(ws, "delete from review_items")).code).toBe("42501");
    const rows = (await pool.query("select value from review_items where workspace_id = $1", [ws])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].value).toBe("ada@example.com");
  });

  it("EVD-48 pages continue from the cursor and a bad cursor is rejected", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    for (let i = 0; i < 5; i++) {
      await ownerInsert(a, randomUUID(), { source_id: `msg-${String(i)}` });
    }
    await ownerInsert(b, randomUUID());
    const store = pgEvidenceStore(pool);
    const p1 = await store.listReviewItems(a, { limit: 2 });
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await store.listReviewItems(a, { limit: 2, cursor: String(p1.nextCursor) });
    expect(p2.items).toHaveLength(2);
    expect(p2.nextCursor).not.toBeNull();
    const p3 = await store.listReviewItems(a, { limit: 2, cursor: String(p2.nextCursor) });
    expect(p3.items).toHaveLength(1);
    expect(p3.nextCursor).toBeNull();
    const all = [...p1.items, ...p2.items, ...p3.items];
    expect(new Set(all.map((i) => i.id)).size).toBe(5);
    // created_at has microseconds; createdAt (ISO) only milliseconds, so compare with the database order
    const ordered = await pool.query<{ id: string }>(
      "select id from review_items where workspace_id = $1 order by created_at desc, id desc",
      [a],
    );
    expect(all.map((i) => i.id)).toEqual(ordered.rows.map((r) => r.id));
    expect(typeof all[0]?.confidence).toBe("number");

    const connect = vi.fn();
    const spy = pgEvidenceStore({ connect } as unknown as pg.Pool);
    await expect(spy.listReviewItems(a, { cursor: "not-a-cursor" })).rejects.toThrow();
    await expect(spy.listReviewItems(a, { limit: 0 })).rejects.toThrow();
    expect(connect).not.toHaveBeenCalled();
  });

  it("EVD-49 deleting a contact removes its held items only, audited", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const actor = randomUUID();
    const user = randomUUID();
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    const ids: string[] = [];
    for (const name of ["C", "D"]) {
      const r = await pool.query("insert into contacts (workspace_id, first_name) values ($1, $2) returning id", [a, name]);
      ids.push(String(r.rows[0].id));
    }
    const [c, d] = ids as [string, string];
    await ownerInsert(a, c);
    await ownerInsert(a, d);
    await ownerInsert(b, c);
    await pool.query(
      `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
       values ($1, 'contacts', $2, 'email', 'v', 'message', 'm1', 'q', 'm', 't', 0.9)`,
      [a, c],
    );
    await pool.query(
      "insert into person_edits (workspace_id, record_table, record_id, field, value, edited_by) values ($1, 'contacts', $2, 'phone', '1', $3)",
      [a, c, user],
    );
    const itemC = String((await pool.query("select id from review_items where workspace_id = $1 and record_id = $2", [a, c])).rows[0].id);
    const auditBefore = Number(
      (await pool.query("select count(*)::int as n from audit_events where workspace_id = $1 and table_name = 'review_items' and operation = 'delete'", [a])).rows[0].n,
    );

    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("set local role mycrm_app");
      await client.query("select set_config('app.workspace_id', $1, true)", [a]);
      await client.query("select set_config('app.actor_kind', 'person', true)");
      await client.query("select set_config('app.actor_id', $1, true)", [actor]);
      await client.query("delete from contacts where id = $1", [c]);
      await client.query("commit");
    } finally {
      client.release();
    }

    const left = (table: string, ws: string, id: string) =>
      pool
        .query(`select count(*)::int as n from ${table} where workspace_id = $1 and record_id = $2`, [ws, id])
        .then((r) => Number(r.rows[0].n));
    expect(await left("review_items", a, c)).toBe(0);
    expect(await left("field_values", a, c)).toBe(0);
    expect(await left("person_edits", a, c)).toBe(0);
    expect(await left("review_items", a, d)).toBe(1);
    expect(await left("review_items", b, c)).toBe(1);

    const audit = (
      await pool.query(
        "select actor_kind, actor_id::text as actor_id, row_id, changed_columns from audit_events where workspace_id = $1 and table_name = 'review_items' and operation = 'delete'",
        [a],
      )
    ).rows;
    expect(audit.length - auditBefore).toBe(1);
    const ev = audit.find((r) => r.row_id === itemC);
    expect(ev?.actor_kind).toBe("person");
    expect(ev?.actor_id).toBe(actor);
    expect(JSON.stringify(audit)).not.toContain("secret quote text");
    const priv = (await pool.query("select has_table_privilege('mycrm_app', 'review_items', 'delete') as ok")).rows[0].ok;
    expect(priv).toBe(false);
  });
});
