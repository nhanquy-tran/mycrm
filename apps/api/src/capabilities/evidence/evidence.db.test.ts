import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { checkAuditCoverage } from "../audit";
import { pgEvidenceStore, type EvidenceInput } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const system = { kind: "system", id: null } as const;
const COLS = ["quote", "model", "task", "confidence", "source_type", "source_id"] as const;

describe.skipIf(!enabled)("evidence (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Evidence')", [ws]);
    return ws;
  };

  const complete: Record<string, unknown> = {
    record_table: "contacts",
    field: "email",
    value: "ada@example.com",
    source_type: "message",
    source_id: "msg-1",
    quote: "reach me at ada@example.com",
    model: "test-model",
    task: "extract-contact",
    confidence: 0.8,
  };

  // owner-side insert from `complete` with overrides; an override of null drops that evidence column
  const ownerInsert = (ws: string, recordId: string, over: Record<string, unknown> = {}) => {
    const row: Record<string, unknown> = { ...complete, workspace_id: ws, record_id: recordId, ...over };
    const keys = Object.keys(row).filter((k) => !(over[k] === null && (COLS as readonly string[]).includes(k)));
    const placeholders = keys.map((_, i) => "$" + String(i + 1)).join(", ");
    return pool.query(
      "insert into field_values (" + keys.join(", ") + ") values (" + placeholders + ")",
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
  const count = async (ws: string) =>
    Number((await pool.query("select count(*)::int as n from field_values where workspace_id = $1", [ws])).rows[0].n);

  // runs sql as mycrm_app with the given workspace in its own rolled-back transaction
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
      confidence: 0.8,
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

  it("EVD-01 migration creates the table with forced RLS, grants and the audit trigger", async () => {
    const t = (
      await pool.query(
        "select relrowsecurity, relforcerowsecurity from pg_class where relnamespace = 'public'::regnamespace and relname = 'field_values'",
      )
    ).rows;
    expect(t).toHaveLength(1);
    expect(t[0].relrowsecurity).toBe(true);
    expect(t[0].relforcerowsecurity).toBe(true);
    const priv = async (p: string) =>
      (await pool.query("select has_table_privilege('mycrm_app', 'field_values', $1) as ok", [p])).rows[0].ok;
    expect(await priv("select")).toBe(true);
    expect(await priv("insert")).toBe(true);
    expect(await priv("update")).toBe(false);
    expect(await priv("delete")).toBe(false);
    const missing = await checkAuditCoverage(pool);
    expect(missing.filter((m) => /field_values/.test(m))).toEqual([]);
  });

  it("EVD-02 an insert missing any evidence column fails", async () => {
    const ws = await newWorkspace();
    for (const col of COLS) {
      expect(await codeOf(ownerInsert(ws, randomUUID(), { [col]: null })), col).toBe("23502");
    }
    expect(await count(ws)).toBe(0);
  });

  it("EVD-02 out-of-range confidence and an unknown source type fail, a complete row succeeds", async () => {
    const ws = await newWorkspace();
    expect(await codeOf(ownerInsert(ws, randomUUID(), { confidence: 1.5 }))).toBe("23514");
    expect(await codeOf(ownerInsert(ws, randomUUID(), { source_type: "web" }))).toBe("23514");
    await ownerInsert(ws, randomUUID(), { confidence: 0.9, source_type: "message" });
    expect(await count(ws)).toBe(1);
  });

  it("EVD-03 the store writes and reads an evidence-backed value newest first", async () => {
    const ws = await newWorkspace();
    const r = randomUUID();
    const store = pgEvidenceStore(pool);
    await store.insertValue(ws, input(r, { value: "first@example.com", quote: "first quote" }), system);
    await store.insertValue(
      ws,
      input(r, {
        value: "second@example.com",
        quote: "second quote",
        model: "m2",
        task: "t2",
        sourceType: "note",
        sourceId: "n-2",
        confidence: 0.9,
      }),
      system,
    );
    const rows = await store.listValues(ws, { recordTable: "contacts", recordId: r, field: "email" });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      value: "second@example.com",
      quote: "second quote",
      model: "m2",
      task: "t2",
      sourceType: "note",
      sourceId: "n-2",
      confidence: 0.9,
    });
    expect(typeof rows[0]?.confidence).toBe("number");
    expect(rows[1]?.value).toBe("first@example.com");
    const events = await pool.query(
      "select actor_kind from audit_events where workspace_id = $1 and table_name = 'field_values' and operation = 'insert'",
      [ws],
    );
    expect(events.rows).toHaveLength(2);
    expect(events.rows.every((e) => e.actor_kind === "system")).toBe(true);
  });

  it("EVD-04 missing evidence and a bad record id are rejected before any query", async () => {
    const ws = await newWorkspace();
    const connect = vi.fn(() => Promise.reject(new Error("should not connect")));
    const store = pgEvidenceStore({ connect, query: connect } as unknown as pg.Pool);
    const r = randomUUID();
    const bad: Record<string, unknown>[] = [
      { quote: "  " },
      { model: "" },
      { task: " " },
      { sourceId: "" },
      { confidence: undefined },
      { sourceType: undefined },
      { recordId: "nope" },
      { recordTable: "deals" },
    ];
    for (const over of bad) {
      await expect(store.insertValue(ws, input(r, over)), JSON.stringify(over)).rejects.toThrow();
    }
    expect(connect).not.toHaveBeenCalled();
    expect(await count(ws)).toBe(0);
    const events = await pool.query("select 1 from audit_events where workspace_id = $1 and table_name = 'field_values'", [ws]);
    expect(events.rows).toHaveLength(0);
  });

  it("EVD-04 a store failure rejects with no row", async () => {
    const ws = await newWorkspace();
    const boom = new Error("pool down");
    const store = pgEvidenceStore({ connect: () => Promise.reject(boom) } as unknown as pg.Pool);
    await expect(store.insertValue(ws, input(randomUUID()))).rejects.toBe(boom);
    expect(await count(ws)).toBe(0);
  });

  it("EVD-05 another workspace and no workspace see nothing", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    await ownerInsert(a, randomUUID());
    await ownerInsert(b, randomUUID());
    const own = await asApp(a, "select workspace_id from field_values");
    expect(own.rows.map((r) => r.workspace_id)).toEqual([a]);
    const intoB = await asApp(
      a,
      "insert into field_values (workspace_id, record_table, record_id, field, source_type, source_id, quote, model, task, confidence) values ($1, 'contacts', $2, 'email', 'message', 'm', 'q', 'mo', 't', 0.5)",
      [b, randomUUID()],
    );
    expect(intoB.code).toBe("42501");
    expect((await asApp(null, "select * from field_values")).rows).toHaveLength(0);
  });

  it("EVD-06 the app role cannot update or delete a value", async () => {
    const ws = await newWorkspace();
    await ownerInsert(ws, randomUUID());
    expect((await asApp(ws, "update field_values set value = 'x'")).code).toBe("42501");
    expect((await asApp(ws, "delete from field_values")).code).toBe("42501");
    const row = await pool.query("select value from field_values where workspace_id = $1", [ws]);
    expect(row.rows).toHaveLength(1);
    expect(row.rows[0].value).toBe("ada@example.com");
  });
});
