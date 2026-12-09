import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkAuditCoverage } from "../audit";
import { pgEvidenceStore } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

type Q = (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;
interface Tx {
  ws: string;
  actor: string;
  owner: Q;
  app: Q;
  appCode: (sql: string, params?: unknown[]) => Promise<string | undefined>;
}

describe.skipIf(!enabled)("person edits (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  beforeAll(() => {
    pool = createPool(url as string);
  });
  afterAll(async () => {
    if (!pool) return;
    // committed fixtures of the store tests; the owner deletes with no actor so the audit trigger records system
    await pool.query("delete from workspaces where id = any($1::uuid[])", [workspaces]).catch(() => undefined);
    await pool.query("delete from users where id = any($1::uuid[])", [users]).catch(() => undefined);
    await pool.end();
  });

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'PersonEdits')", [ws]);
    return ws;
  };
  const newUser = async () => {
    const id = randomUUID();
    users.push(id);
    await pool.query("insert into users (id, email) values ($1, $2)", [id, `${id}@t.test`]);
    return id;
  };
  const person = (id: string) => ({ kind: "person", id }) as const;
  const ai = (recordId: string, field: string, value: string | null, confidence = 0.5) => ({
    recordTable: "contacts",
    recordId,
    field,
    value,
    sourceType: "message",
    sourceId: "m-1",
    quote: "a quote",
    model: "test-model",
    task: "extract",
    confidence,
  });
  const edit = (recordId: string, field: string, value: string | null) => ({ recordTable: "contacts", recordId, field, value });
  const target = (recordId: string, field: string) => ({ recordTable: "contacts", recordId, field });

  // one rolled-back transaction per scenario; the person actor is set, `app` runs as mycrm_app
  const inTx = async (fn: (t: Tx) => Promise<void>) => {
    const c = await pool.connect();
    const ws = randomUUID();
    const actor = randomUUID();
    try {
      await c.query("begin");
      await c.query("insert into workspaces (id, name) values ($1, 'PersonEdits')", [ws]);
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
      await fn({ ws, actor, owner, app, appCode });
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  };
  const insertEdit = (t: Tx, recordId: string, table = "contacts", ws = t.ws, value: string | null = "v") =>
    t.owner(
      "insert into person_edits (workspace_id, record_table, record_id, field, value) values ($1, $2, $3, 'phone', $4)",
      [ws, table, recordId, value],
    );

  it("EVD-20 migration creates the table with forced RLS, grants and the audit trigger", async () => {
    const cls = await pool.query("select relrowsecurity, relforcerowsecurity from pg_class where oid = 'public.person_edits'::regclass");
    expect(cls.rows[0]?.relrowsecurity).toBe(true);
    expect(cls.rows[0]?.relforcerowsecurity).toBe(true);
    const priv = await pool.query(
      `select has_table_privilege('mycrm_app', 'person_edits', 'select') as s,
              has_table_privilege('mycrm_app', 'person_edits', 'insert') as i,
              has_table_privilege('mycrm_app', 'person_edits', 'update') as u,
              has_table_privilege('mycrm_app', 'person_edits', 'delete') as d`,
    );
    expect(priv.rows[0]).toEqual({ s: true, i: true, u: false, d: false });
    expect((await checkAuditCoverage(pool)).filter((m) => /person_edits/.test(m))).toEqual([]);
  });

  it("EVD-21 a person edit is stored with the editor and audited", async () => {
    const ws = await newWorkspace();
    const u = await newUser();
    const r = randomUUID();
    await pgEvidenceStore(pool).recordPersonEdit(ws, edit(r, "phone", "+49 30 1234"), person(u));
    const rows = (await pool.query("select value, edited_by::text as edited_by from person_edits where workspace_id = $1 and record_id = $2", [ws, r])).rows;
    expect(rows).toEqual([{ value: "+49 30 1234", edited_by: u }]);
    const audit = (
      await pool.query(
        "select actor_kind, actor_id::text as actor_id from audit_events where workspace_id = $1 and table_name = 'person_edits' and operation = 'insert'",
        [ws],
      )
    ).rows;
    expect(audit).toEqual([{ actor_kind: "person", actor_id: u }]);
  });

  it("EVD-21 deleting the editor's user keeps the edit and its lock", async () => {
    const ws = await newWorkspace();
    const u = await newUser();
    const r = randomUUID();
    const store = pgEvidenceStore(pool);
    await store.recordPersonEdit(ws, edit(r, "phone", "+49 30 1234"), person(u));
    await store.insertValue(ws, ai(r, "phone", "+1 555 0000", 0.99));
    await pool.query("delete from users where id = $1", [u]);
    const rows = (await pool.query("select value, edited_by from person_edits where workspace_id = $1 and record_id = $2", [ws, r])).rows;
    expect(rows).toEqual([{ value: "+49 30 1234", edited_by: null }]);
    const win = await store.getWinningValue(ws, target(r, "phone"));
    expect(win?.value).toBe("+49 30 1234");
    expect(win?.source).toBe("person");
    expect(win?.editedBy).toBeNull();
  });

  it("EVD-22 a person edit beats a later confident AI value, else the newest AI value wins, else none", async () => {
    const ws = await newWorkspace();
    const u = await newUser();
    const r = randomUUID();
    const store = pgEvidenceStore(pool);
    await store.insertValue(ws, ai(r, "email", "a@old.example"));
    await store.recordPersonEdit(ws, edit(r, "email", "a@new.example"), person(u));
    await store.insertValue(ws, ai(r, "email", "a@ai.example", 0.99));
    await store.insertValue(ws, ai(r, "phone", "111", 0.9));
    await store.insertValue(ws, ai(r, "phone", "222", 0.1));

    const email = await store.getWinningValue(ws, target(r, "email"));
    expect(email?.value).toBe("a@new.example");
    expect(email?.source).toBe("person");
    expect((await store.listValues(ws, target(r, "email"))).map((v) => v.value)).toContain("a@ai.example");

    const phone = await store.getWinningValue(ws, target(r, "phone"));
    expect(phone?.value).toBe("222");
    expect(phone?.source).toBe("ai");

    expect(await store.getWinningValue(ws, target(r, "title"))).toBeNull();
  });

  it("EVD-23 a second person's edit replaces the first and stays over AI", async () => {
    const ws = await newWorkspace();
    const u1 = await newUser();
    const u2 = await newUser();
    const r = randomUUID();
    const store = pgEvidenceStore(pool);
    await store.recordPersonEdit(ws, edit(r, "phone", "first"), person(u1));
    await store.recordPersonEdit(ws, edit(r, "phone", "second"), person(u2));
    await store.insertValue(ws, ai(r, "phone", "from-ai", 0.99));
    const win = await store.getWinningValue(ws, target(r, "phone"));
    expect(win?.value).toBe("second");
    expect(win?.source).toBe("person");
    expect(win?.editedBy).toBe(u2);
    const n = (await pool.query("select count(*)::int as n from person_edits where workspace_id = $1 and record_id = $2", [ws, r])).rows[0]?.n;
    expect(n).toBe(2);
  });

  it("EVD-24 a cleared field stays empty after an AI write", async () => {
    const ws = await newWorkspace();
    const u = await newUser();
    const r = randomUUID();
    const store = pgEvidenceStore(pool);
    await store.insertValue(ws, ai(r, "title", "CTO"));
    await store.recordPersonEdit(ws, edit(r, "title", null), person(u));
    await store.insertValue(ws, ai(r, "title", "CEO", 0.99));
    const win = await store.getWinningValue(ws, target(r, "title"));
    expect(win?.source).toBe("person");
    expect(win?.value).toBeNull();
  });

  it("EVD-26 another workspace and no workspace see nothing", async () => {
    await inTx(async (t) => {
      const wsB = randomUUID();
      await t.owner("insert into workspaces (id, name) values ($1, 'Other')", [wsB]);
      await insertEdit(t, randomUUID());
      await insertEdit(t, randomUUID(), "contacts", wsB);
      const seen = await t.app("select workspace_id::text as ws from person_edits");
      expect(seen.map((r) => r.ws)).toEqual([t.ws]);
      expect(
        await t.appCode(
          "insert into person_edits (workspace_id, record_table, record_id, field, value) values ($1, 'contacts', $2, 'phone', 'x')",
          [wsB, randomUUID()],
        ),
      ).toBe("42501");
      await t.owner("select set_config('app.workspace_id', '', true)");
      expect(await t.app("select id from person_edits")).toHaveLength(0);
    });
  });

  it("EVD-27 the app role cannot update or delete a person edit", async () => {
    await inTx(async (t) => {
      const r = randomUUID();
      await insertEdit(t, r, "contacts", t.ws, "original");
      expect(await t.appCode("update person_edits set value = 'changed' where record_id = $1", [r])).toBe("42501");
      expect(await t.appCode("delete from person_edits where record_id = $1", [r])).toBe("42501");
      const rows = await t.owner("select value from person_edits where record_id = $1", [r]);
      expect(rows).toEqual([{ value: "original" }]);
    });
  });

  it("EVD-28 two concurrent edits are both kept and one wins stably", async () => {
    const ws = await newWorkspace();
    const u1 = await newUser();
    const u2 = await newUser();
    const r = randomUUID();
    const open = async (u: string, value: string) => {
      const c = await pool.connect();
      await c.query("begin");
      await c.query("set local role mycrm_app");
      await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
      await c.query("select set_config('app.actor_kind', 'person', true)");
      await c.query("select set_config('app.actor_id', $1, true)", [u]);
      await c.query(
        "insert into person_edits (workspace_id, record_table, record_id, field, value, edited_by) values ($1, 'contacts', $2, 'phone', $3, $4)",
        [ws, r, value, u],
      );
      return c;
    };
    const c1 = await open(u1, "one");
    const c2 = await open(u2, "two");
    try {
      await c1.query("commit");
      await c2.query("commit");
    } finally {
      c1.release();
      c2.release();
    }
    const rows = (
      await pool.query("select value from person_edits where workspace_id = $1 and record_id = $2 order by created_at desc, id desc", [ws, r])
    ).rows;
    expect(rows).toHaveLength(2);
    const store = pgEvidenceStore(pool);
    const first = await store.getWinningValue(ws, target(r, "phone"));
    const second = await store.getWinningValue(ws, target(r, "phone"));
    expect(first?.value).toBe(rows[0]?.value);
    expect(second?.value).toBe(rows[0]?.value);
  });

  it("EVD-29 deleting a contact deletes its person edits with an audit event", async () => {
    await inTx(async (t) => {
      const wsB = randomUUID();
      await t.owner("insert into workspaces (id, name) values ($1, 'Other')", [wsB]);
      const id = async (sql: string) => String((await t.owner(sql, [t.ws]))[0]?.id);
      const r = await id("insert into contacts (workspace_id, first_name) values ($1, 'Ada') returning id");
      const s = await id("insert into contacts (workspace_id, first_name) values ($1, 'Bob') returning id");
      const c = await id("insert into companies (workspace_id, name) values ($1, 'Acme') returning id");
      await insertEdit(t, r);
      await insertEdit(t, s);
      await insertEdit(t, c, "companies");
      await insertEdit(t, r, "contacts", wsB);
      await t.owner(
        `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
         values ($1, 'contacts', $2, 'email', 'a@t.test', 'message', 'm1', 'q', 'm', 't', 0.5)`,
        [t.ws, r],
      );
      const deletes = async () =>
        Number(
          (await t.owner("select count(*)::int as n from audit_events where workspace_id = $1 and table_name = 'person_edits' and operation = 'delete'", [t.ws]))[0]?.n,
        );
      const before = await deletes();
      await t.app("delete from contacts where id = $1", [r]);
      const left = (rid: string, ws = t.ws) =>
        t.owner("select id from person_edits where record_id = $1 and workspace_id = $2", [rid, ws]);
      expect(await left(r)).toHaveLength(0);
      expect(await t.owner("select id from field_values where record_id = $1", [r])).toHaveLength(0);
      expect((await deletes()) - before).toBe(1);

      await t.app("delete from companies where id = $1", [c]);
      expect(await left(c)).toHaveLength(0);
      expect((await deletes()) - before).toBe(2);
      const actors = await t.owner(
        "select actor_kind, actor_id::text as actor_id from audit_events where workspace_id = $1 and table_name = 'person_edits' and operation = 'delete'",
        [t.ws],
      );
      for (const a of actors) expect(a).toEqual({ actor_kind: "person", actor_id: t.actor });

      expect(await left(s)).toHaveLength(1);
      expect(await left(r, wsB)).toHaveLength(1);
      const priv = await t.owner("select has_table_privilege('mycrm_app', 'person_edits', 'delete') as d");
      expect(priv[0]?.d).toBe(false);
      const def = await t.owner("select pg_get_functiondef('public.evidence_delete_for_record'::regproc) as def");
      expect(String(def[0]?.def)).toMatch(/delete from public\.field_values/);
    });
  });

  it("EVD-29 an owner that does not bypass RLS still makes the record delete fail", async () => {
    await inTx(async (t) => {
      const r = String((await t.owner("insert into contacts (workspace_id, first_name) values ($1, 'Ada') returning id", [t.ws]))[0]?.id);
      await insertEdit(t, r);
      const role = "nobypass_" + randomUUID().replace(/-/g, "").slice(0, 12);
      await t.owner(`create role ${role} nosuperuser nobypassrls`);
      await t.owner(`alter function public.evidence_delete_for_record() owner to ${role}`);
      expect(await t.appCode("delete from contacts where id = $1", [r])).toBe("42501");
      expect(await t.owner("select id from contacts where id = $1", [r])).toHaveLength(1);
      expect(await t.owner("select id from person_edits where record_id = $1", [r])).toHaveLength(1);
    });
  });
});
