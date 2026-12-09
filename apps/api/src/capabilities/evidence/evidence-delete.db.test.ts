import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RECORD_TABLES } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const FIVE = ["contacts", "companies", "deals", "tasks", "notes"] as const;

type Q = (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;
interface Tx {
  ws: string;
  actor: string;
  owner: Q;
  app: Q;
  appCode: (sql: string, params?: unknown[]) => Promise<string | undefined>;
}

describe.skipIf(!enabled)("evidence delete cascade (database)", () => {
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
      await c.query("insert into workspaces (id, name) values ($1, 'EvidenceDelete')", [ws]);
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
          await c.query("reset role");
          await c.query("rollback to savepoint s");
          return (e as { code?: string }).code;
        }
      };
      await fn({ ws, actor, owner, app, appCode });
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  };

  const ev = (t: Tx, table: string, id: string, ws = t.ws, field = "email") =>
    t.owner(
      `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
       values ($1, $2, $3, $4, 'v', 'message', 'm1', 'secret quote text', 'test-model', 'extract', 0.8)`,
      [ws, table, id, field],
    );
  const evCount = async (t: Tx, table: string, id: string, ws = t.ws) =>
    Number((await t.owner("select count(*)::int as n from field_values where workspace_id = $1 and record_table = $2 and record_id = $3", [ws, table, id]))[0]?.n);
  const contact = async (t: Tx, companyId: string | null = null) =>
    String((await t.owner("insert into contacts (workspace_id, first_name, company_id) values ($1, 'Ada', $2) returning id", [t.ws, companyId]))[0]?.id);
  const company = async (t: Tx) =>
    String((await t.owner("insert into companies (workspace_id, name) values ($1, 'Acme') returning id", [t.ws]))[0]?.id);
  const deal = async (t: Tx, contactId: string | null = null) =>
    String((await t.owner("insert into deals (workspace_id, name, contact_id) values ($1, 'Deal', $2) returning id", [t.ws, contactId]))[0]?.id);
  const task = async (t: Tx, col: "deal_id" | "contact_id" | "company_id", id: string) =>
    String((await t.owner(`insert into tasks (workspace_id, title, ${col}) values ($1, 'T', $2) returning id`, [t.ws, id]))[0]?.id);
  const note = async (t: Tx, col: "deal_id" | "contact_id" | "company_id", id: string) =>
    String((await t.owner(`insert into notes (workspace_id, body, ${col}) values ($1, 'N', $2) returning id`, [t.ws, id]))[0]?.id);
  const fvAudit = async (t: Tx) =>
    Number((await t.owner("select count(*)::int as n from audit_events where workspace_id = $1 and table_name = 'field_values' and operation = 'delete'", [t.ws]))[0]?.n);

  it("EVD-60 the function is definer-only, on every records table, and the app role still cannot delete directly", async () => {
    await inTx(async (t) => {
      const fn = await t.owner(
        `select p.prosecdef, p.proconfig, has_function_privilege('mycrm_app', p.oid, 'execute') as app_exec,
                has_function_privilege('public', p.oid, 'execute') as public_exec
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'evidence_delete_for_record'`,
      );
      expect(fn).toHaveLength(1);
      expect(fn[0]?.prosecdef).toBe(true);
      expect(String(fn[0]?.proconfig)).toMatch(/search_path=("")?$/);
      expect(fn[0]?.app_exec).toBe(false);
      expect(fn[0]?.public_exec).toBe(false);

      const tables = [...new Set<string>([...FIVE, ...RECORD_TABLES])];
      for (const table of tables) {
        const trg = await t.owner(
          `select t.tgtype from pg_trigger t join pg_proc p on p.oid = t.tgfoid
            where t.tgrelid = ('public.' || $1)::regclass and p.proname = 'evidence_delete_for_record' and not t.tgisinternal`,
          [table],
        );
        expect(trg, table).toHaveLength(1);
        const type = Number(trg[0]?.tgtype);
        // tgtype bits: 1 row, 2 before, 8 delete
        expect(type & 1, table).toBe(1);
        expect(type & 2, table).toBe(0);
        expect(type & 8, table).toBe(8);
      }
      const none = await t.owner(
        `select count(*)::int as n from pg_trigger t join pg_proc p on p.oid = t.tgfoid
          where t.tgrelid = 'public.pipeline_stages'::regclass and p.proname = 'evidence_delete_for_record'`,
      );
      expect(none[0]?.n).toBe(0);

      expect(await t.appCode("delete from field_values")).toBe("42501");
    });
  });

  it("EVD-61 deleting a contact removes its values and quotes only", async () => {
    await inTx(async (t) => {
      const c1 = await contact(t);
      const c2 = await contact(t);
      await ev(t, "contacts", c1, t.ws, "email");
      await ev(t, "contacts", c1, t.ws, "phone");
      await ev(t, "contacts", c2);
      await t.app("delete from contacts where id = $1", [c1]);
      expect(await evCount(t, "contacts", c1)).toBe(0);
      expect(await evCount(t, "contacts", c2)).toBe(1);
    });
  });

  it("EVD-62 deleting a company removes its values and keeps its contacts' values", async () => {
    await inTx(async (t) => {
      const k = await company(t);
      const c = await contact(t, k);
      await ev(t, "companies", k, t.ws, "name");
      await ev(t, "contacts", c);
      await t.app("delete from companies where id = $1", [k]);
      expect(await evCount(t, "companies", k)).toBe(0);
      const rows = await t.owner("select company_id from contacts where id = $1", [c]);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.company_id).toBeNull();
      expect(await evCount(t, "contacts", c)).toBe(1);
    });
  });

  it("EVD-63 each deleted evidence row has one audit event with the person actor", async () => {
    await inTx(async (t) => {
      const c = await contact(t);
      await ev(t, "contacts", c, t.ws, "email");
      await ev(t, "contacts", c, t.ws, "phone");
      const ids = (await t.owner("select id::text as id from field_values where record_id = $1", [c])).map((r) => String(r.id));
      expect(ids).toHaveLength(2);
      const before = await fvAudit(t);
      await t.app("delete from contacts where id = $1", [c]);
      const rows = await t.owner(
        "select actor_kind, actor_id::text as actor_id, row_id, changed_columns from audit_events where workspace_id = $1 and table_name = 'field_values' and operation = 'delete'",
        [t.ws],
      );
      expect(rows.length - before).toBe(2);
      expect(rows.map((r) => r.row_id).sort()).toEqual([...ids].sort());
      for (const r of rows) {
        expect(r.actor_kind).toBe("person");
        expect(r.actor_id).toBe(t.actor);
        expect(JSON.stringify(r)).not.toContain("secret quote text");
      }
    });
  });

  it("EVD-64 another workspace's rows with the same record id survive", async () => {
    await inTx(async (t) => {
      const wsB = randomUUID();
      await t.owner("insert into workspaces (id, name) values ($1, 'Other')", [wsB]);
      const c = await contact(t);
      await ev(t, "contacts", c);
      await ev(t, "contacts", c, wsB);
      await t.app("delete from contacts where id = $1", [c]);
      expect(await evCount(t, "contacts", c)).toBe(0);
      expect(await evCount(t, "contacts", c, wsB)).toBe(1);
    });
  });

  it("EVD-65 a failing evidence delete keeps the record and its rows", async () => {
    await inTx(async (t) => {
      const c = await contact(t);
      await ev(t, "contacts", c);
      await t.owner(
        `create function pg_temp.boom() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$`,
      );
      await t.owner("create trigger boom before delete on public.field_values for each row execute function pg_temp.boom()");
      const code = await t.appCode("delete from contacts where id = $1", [c]);
      expect(code).toBeDefined();
      expect(await t.owner("select 1 from contacts where id = $1", [c])).toHaveLength(1);
      expect(await evCount(t, "contacts", c)).toBe(1);
    });
  });

  it("EVD-65 an owner that does not bypass RLS makes the record delete fail", async () => {
    await inTx(async (t) => {
      const c = await contact(t);
      await ev(t, "contacts", c);
      const role = "nobypass_" + randomUUID().replace(/-/g, "").slice(0, 12);
      await t.owner(`create role ${role} nosuperuser nobypassrls`);
      await t.owner(`alter function public.evidence_delete_for_record() owner to ${role}`);
      const code = await t.appCode("delete from contacts where id = $1", [c]);
      expect(code).toBe("42501");
      expect(await t.owner("select 1 from contacts where id = $1", [c])).toHaveLength(1);
      expect(await evCount(t, "contacts", c)).toBe(1);
    });
  });

  it("EVD-66 deleting a record with no evidence succeeds", async () => {
    await inTx(async (t) => {
      const c = await contact(t);
      const before = await fvAudit(t);
      await t.app("delete from contacts where id = $1", [c]);
      expect(await t.owner("select 1 from contacts where id = $1", [c])).toHaveLength(0);
      expect((await fvAudit(t)) - before).toBe(0);
    });
  });

  it("EVD-68 deleting a deal removes its evidence and its cascaded tasks' and notes' evidence", async () => {
    await inTx(async (t) => {
      const d = await deal(t);
      const d2 = await deal(t);
      const tk = await task(t, "deal_id", d);
      const nt = await note(t, "deal_id", d);
      await ev(t, "deals", d);
      await ev(t, "tasks", tk);
      await ev(t, "notes", nt);
      await ev(t, "deals", d2);
      const before = await fvAudit(t);
      await t.app("delete from deals where id = $1", [d]);
      expect(await evCount(t, "deals", d)).toBe(0);
      expect(await evCount(t, "tasks", tk)).toBe(0);
      expect(await evCount(t, "notes", nt)).toBe(0);
      expect(await evCount(t, "deals", d2)).toBe(1);
      const rows = await t.owner(
        "select actor_kind, actor_id::text as actor_id from audit_events where workspace_id = $1 and table_name = 'field_values' and operation = 'delete'",
        [t.ws],
      );
      expect(rows.length - before).toBe(3);
      for (const r of rows) {
        expect(r.actor_kind).toBe("person");
        expect(r.actor_id).toBe(t.actor);
      }
    });
  });

  it("EVD-68 deleting a contact removes its cascaded tasks' and notes' evidence and keeps its deal's", async () => {
    await inTx(async (t) => {
      const c = await contact(t);
      const tk = await task(t, "contact_id", c);
      const nt = await note(t, "contact_id", c);
      const d = await deal(t, c);
      await ev(t, "contacts", c);
      await ev(t, "tasks", tk);
      await ev(t, "notes", nt);
      await ev(t, "deals", d);
      await t.app("delete from contacts where id = $1", [c]);
      expect(await evCount(t, "contacts", c)).toBe(0);
      expect(await evCount(t, "tasks", tk)).toBe(0);
      expect(await evCount(t, "notes", nt)).toBe(0);
      const rows = await t.owner("select contact_id from deals where id = $1", [d]);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.contact_id).toBeNull();
      expect(await evCount(t, "deals", d)).toBe(1);
    });
  });

  it("EVD-67 deleting a workspace removes its evidence through the cascade", async () => {
    await inTx(async (t) => {
      const k = await company(t);
      const c = await contact(t);
      const d = await deal(t);
      const tk = await task(t, "deal_id", d);
      const nt = await note(t, "deal_id", d);
      for (const [table, id] of [["companies", k], ["contacts", c], ["deals", d], ["tasks", tk], ["notes", nt]] as const) {
        await ev(t, table, id);
      }
      // owner deletes with no actor set: the audit trigger records system
      await t.owner("select set_config('app.actor_kind', '', true), set_config('app.actor_id', '', true)");
      await t.owner("delete from workspaces where id = $1", [t.ws]);
      for (const table of [...FIVE, "field_values"]) {
        const rows = await t.owner(`select count(*)::int as n from ${table} where workspace_id = $1`, [t.ws]);
        expect(rows[0]?.n, table).toBe(0);
      }
    });
  });
});
