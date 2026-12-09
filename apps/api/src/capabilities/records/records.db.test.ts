import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkAuditCoverage } from "../audit";
import { withWorkspace } from "../workspaces";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const system = { kind: "system", id: null } as const;

describe.skipIf(!enabled)("records (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Records')", [ws]);
    return ws;
  };

  // owner-side seed (the owner has no actor, so the audit trigger records it as system)
  const seedCompany = async (ws: string, name: string) =>
    String((await pool.query("insert into companies (workspace_id, name) values ($1, $2) returning id", [ws, name])).rows[0].id);
  const seedContact = async (ws: string, firstName: string, companyId: string | null = null) =>
    String(
      (
        await pool.query("insert into contacts (workspace_id, first_name, company_id) values ($1, $2, $3) returning id", [
          ws,
          firstName,
          companyId,
        ])
      ).rows[0].id,
    );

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
      return { rows: r.rows as Record<string, unknown>[], count: r.rowCount ?? 0, code: undefined as string | undefined };
    } catch (e) {
      await c.query("rollback").catch(() => undefined);
      return { rows: [], count: 0, code: (e as { code?: string }).code };
    } finally {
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
    await pool.end();
  });

  it("REC-01 migration creates both tables with forced RLS, grants and the audit trigger", async () => {
    const tables = (
      await pool.query(
        `select relname, relrowsecurity, relforcerowsecurity from pg_class
         where relnamespace = 'public'::regnamespace and relname in ('companies', 'contacts') order by relname`,
      )
    ).rows as { relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }[];
    expect(tables.map((t) => t.relname)).toEqual(["companies", "contacts"]);
    for (const t of tables) {
      expect(t.relrowsecurity).toBe(true);
      expect(t.relforcerowsecurity).toBe(true);
      for (const privilege of ["select", "insert", "update", "delete"]) {
        const r = await pool.query("select has_table_privilege('mycrm_app', $1, $2) as ok", [t.relname, privilege]);
        expect(r.rows[0].ok, `${t.relname} ${privilege}`).toBe(true);
      }
    }
    const missing = await checkAuditCoverage(pool);
    expect(missing.filter((m) => /companies|contacts/.test(m))).toEqual([]);
  });

  it("REC-02 two concurrent inserts of the same company name leave one row", async () => {
    const ws = await newWorkspace();
    const insert = (name: string) =>
      withWorkspace(pool, ws, (c) => c.query("insert into companies (workspace_id, name) values ($1, $2)", [ws, name]), system);
    const results = await Promise.allSettled([insert("Acme"), insert("acme")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    expect((failed?.reason as { code?: string } | undefined)?.code).toBe("23505");
    const rows = await pool.query("select name from companies where workspace_id = $1 and lower(name) = 'acme'", [ws]);
    expect(rows.rows).toHaveLength(1);
  });

  it("REC-05 deleting a company clears the link and keeps the contact", async () => {
    const ws = await newWorkspace();
    const company = await seedCompany(ws, "Acme");
    const contact = await seedContact(ws, "Ada", company);
    await withWorkspace(pool, ws, (c) => c.query("delete from companies where id = $1", [company]), system);

    const kept = await pool.query("select company_id from contacts where id = $1", [contact]);
    expect(kept.rows).toHaveLength(1);
    expect(kept.rows[0].company_id).toBeNull();
    const events = await pool.query(
      "select operation from audit_events where workspace_id = $1 and table_name = 'contacts' and row_id = $2 and operation = 'update'",
      [ws, contact],
    );
    expect(events.rows).toHaveLength(1);
  });

  it("REC-06 another workspace and no workspace see nothing", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const aCompany = await seedCompany(a, "A Co");
    const bCompany = await seedCompany(b, "B Co");
    await seedContact(a, "Ann", aCompany);
    const bContact = await seedContact(b, "Bob", bCompany);

    const companies = await asApp(a, "select workspace_id from companies");
    expect(companies.rows.map((r) => r.workspace_id)).toEqual([a]);
    const contacts = await asApp(a, "select workspace_id from contacts");
    expect(contacts.rows.map((r) => r.workspace_id)).toEqual([a]);

    const upd = await asApp(a, "update contacts set last_name = 'x' where id = $1", [bContact]);
    expect(upd.count).toBe(0);
    const del = await asApp(a, "delete from companies where id = $1", [bCompany]);
    expect(del.count).toBe(0);

    const intoB = await asApp(a, "insert into companies (workspace_id, name) values ($1, 'Sneaky')", [b]);
    expect(intoB.code).toBe("42501");
    const contactIntoB = await asApp(a, "insert into contacts (workspace_id, first_name) values ($1, 'Sneaky')", [b]);
    expect(contactIntoB.code).toBe("42501");

    const crossLink = await asApp(a, "insert into contacts (workspace_id, first_name, company_id) values ($1, 'Eve', $2)", [a, bCompany]);
    expect(crossLink.code).toBe("23503");

    expect((await asApp(null, "select * from companies")).rows).toHaveLength(0);
    expect((await asApp(null, "select * from contacts")).rows).toHaveLength(0);

    const bStill = await pool.query("select last_name from contacts where id = $1", [bContact]);
    expect(bStill.rows[0].last_name).toBeNull();
  });
});
