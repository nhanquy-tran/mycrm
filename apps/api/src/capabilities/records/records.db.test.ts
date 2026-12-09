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

  const seedStage = async (ws: string, name: string) =>
    String((await pool.query("insert into pipeline_stages (workspace_id, name) values ($1, $2) returning id", [ws, name])).rows[0].id);
  const seedDeal = async (ws: string, name: string, extra: { stage?: string; company?: string; contact?: string } = {}) =>
    String(
      (
        await pool.query(
          "insert into deals (workspace_id, name, stage_id, company_id, contact_id) values ($1, $2, $3, $4, $5) returning id",
          [ws, name, extra.stage ?? null, extra.company ?? null, extra.contact ?? null],
        )
      ).rows[0].id,
    );
  const seedTask = async (ws: string, link: "deal_id" | "contact_id" | "company_id", id: string) =>
    String((await pool.query(`insert into tasks (workspace_id, title, ${link}) values ($1, 'T', $2) returning id`, [ws, id])).rows[0].id);
  const seedNote = async (ws: string, link: "deal_id" | "contact_id" | "company_id", id: string) =>
    String((await pool.query(`insert into notes (workspace_id, body, ${link}) values ($1, 'N', $2) returning id`, [ws, id])).rows[0].id);
  const auditRows = async (ws: string, table: string, rowId: string) =>
    (
      await pool.query("select operation from audit_events where workspace_id = $1 and table_name = $2 and row_id = $3", [ws, table, rowId])
    ).rows.map((r) => String(r.operation));

  it("REC-20 migration creates the four tables with forced RLS, grants, the audit trigger and the contacts key", async () => {
    const names = ["deals", "notes", "pipeline_stages", "tasks"];
    const tables = (
      await pool.query(
        `select relname, relrowsecurity, relforcerowsecurity from pg_class
         where relnamespace = 'public'::regnamespace and relname = any($1) order by relname`,
        [names],
      )
    ).rows as { relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }[];
    expect(tables.map((t) => t.relname)).toEqual(names);
    for (const t of tables) {
      expect(t.relrowsecurity).toBe(true);
      expect(t.relforcerowsecurity).toBe(true);
      for (const privilege of ["select", "insert", "update", "delete"]) {
        const r = await pool.query("select has_table_privilege('mycrm_app', $1, $2) as ok", [t.relname, privilege]);
        expect(r.rows[0].ok, `${t.relname} ${privilege}`).toBe(true);
      }
    }
    const missing = await checkAuditCoverage(pool);
    expect(missing.filter((m) => /deals|notes|pipeline_stages|tasks/.test(m))).toEqual([]);

    const key = await pool.query(
      `select contype, (select array_agg(attname::text order by attname) from pg_attribute
         where attrelid = conrelid and attnum = any(conkey)) as cols
       from pg_constraint where conname = 'contacts_id_workspace_key' and conrelid = 'contacts'::regclass`,
    );
    expect(key.rows).toHaveLength(1);
    expect(key.rows[0].contype).toBe("u");
    expect(key.rows[0].cols).toEqual(["id", "workspace_id"]);
  });

  it("REC-21 two concurrent inserts of the same stage name leave one row", async () => {
    const ws = await newWorkspace();
    const insert = (name: string) =>
      withWorkspace(pool, ws, (c) => c.query("insert into pipeline_stages (workspace_id, name) values ($1, $2)", [ws, name]), system);
    const results = await Promise.allSettled([insert("Qualified"), insert("qualified")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    expect((failed?.reason as { code?: string } | undefined)?.code).toBe("23505");
    const rows = await pool.query("select name from pipeline_stages where workspace_id = $1 and lower(name) = 'qualified'", [ws]);
    expect(rows.rows).toHaveLength(1);
  });

  it("REC-25 another workspace and no workspace see nothing", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const tables = ["pipeline_stages", "deals", "tasks", "notes"];
    for (const ws of [a, b]) {
      const stage = await seedStage(ws, "S");
      const deal = await seedDeal(ws, "D", { stage });
      await seedTask(ws, "deal_id", deal);
      await seedNote(ws, "deal_id", deal);
    }
    const bDeal = String((await pool.query("select id from deals where workspace_id = $1", [b])).rows[0].id);

    for (const t of tables) {
      const seen = await asApp(a, `select workspace_id from ${t}`);
      expect(seen.rows.map((r) => r.workspace_id), t).toEqual([a]);
      expect((await asApp(null, `select * from ${t}`)).rows, t).toHaveLength(0);
    }

    expect((await asApp(a, "update deals set name = 'x' where id = $1", [bDeal])).count).toBe(0);
    expect((await asApp(a, "delete from deals where id = $1", [bDeal])).count).toBe(0);
    expect((await asApp(a, "insert into pipeline_stages (workspace_id, name) values ($1, 'Sneaky')", [b])).code).toBe("42501");
    expect((await asApp(a, "insert into deals (workspace_id, name) values ($1, 'Sneaky')", [b])).code).toBe("42501");
    expect((await asApp(a, "insert into tasks (workspace_id, title, deal_id) values ($1, 'T', $2)", [b, bDeal])).code).toBe("42501");
    expect((await asApp(a, "insert into notes (workspace_id, body, deal_id) values ($1, 'N', $2)", [b, bDeal])).code).toBe("42501");

    const crossTask = await asApp(a, "insert into tasks (workspace_id, title, deal_id) values ($1, 'T', $2)", [a, bDeal]);
    expect(crossTask.code).toBe("23503");
    const crossNote = await asApp(a, "insert into notes (workspace_id, body, deal_id) values ($1, 'N', $2)", [a, bDeal]);
    expect(crossNote.code).toBe("23503");
    const bStage = String((await pool.query("select id from pipeline_stages where workspace_id = $1", [b])).rows[0].id);
    const crossDeal = await asApp(a, "insert into deals (workspace_id, name, stage_id) values ($1, 'D2', $2)", [a, bStage]);
    expect(crossDeal.code).toBe("23503");

    const noLink = await asApp(a, "insert into tasks (workspace_id, title) values ($1, 'T')", [a]);
    expect(noLink.code).toBe("23514");

    const bName = await pool.query("select name from deals where id = $1", [bDeal]);
    expect(bName.rows[0].name).toBe("D");
  });

  it("REC-26 deleting a deal removes its task and note and records each delete", async () => {
    const ws = await newWorkspace();
    const deal = await seedDeal(ws, "Big");
    const task = await seedTask(ws, "deal_id", deal);
    const note = await seedNote(ws, "deal_id", deal);

    await withWorkspace(pool, ws, (c) => c.query("delete from deals where id = $1", [deal]), system);

    expect((await pool.query("select 1 from deals where id = $1", [deal])).rows).toHaveLength(0);
    expect((await pool.query("select 1 from tasks where id = $1", [task])).rows).toHaveLength(0);
    expect((await pool.query("select 1 from notes where id = $1", [note])).rows).toHaveLength(0);
    expect(await auditRows(ws, "deals", deal)).toContain("delete");
    expect(await auditRows(ws, "tasks", task)).toContain("delete");
    expect(await auditRows(ws, "notes", note)).toContain("delete");
  });

  it("REC-26 deleting a contact or a company removes its tasks and notes and keeps its deals", async () => {
    const ws = await newWorkspace();
    const company = await seedCompany(ws, "K");
    const contact = await seedContact(ws, "C");
    const deal = await seedDeal(ws, "D", { company, contact });
    const cTask = await seedTask(ws, "contact_id", contact);
    const cNote = await seedNote(ws, "contact_id", contact);
    const kTask = await seedTask(ws, "company_id", company);
    const kNote = await seedNote(ws, "company_id", company);
    const updatesOfDeal = async () => (await auditRows(ws, "deals", deal)).filter((o) => o === "update").length;
    const before = await updatesOfDeal();

    await withWorkspace(pool, ws, (c) => c.query("delete from contacts where id = $1", [contact]), system);
    expect(await updatesOfDeal()).toBe(before + 1);
    await withWorkspace(pool, ws, (c) => c.query("delete from companies where id = $1", [company]), system);
    expect(await updatesOfDeal()).toBe(before + 2);

    for (const [table, id] of [
      ["tasks", cTask],
      ["notes", cNote],
      ["tasks", kTask],
      ["notes", kNote],
    ] as const) {
      expect((await pool.query(`select 1 from ${table} where id = $1`, [id])).rows).toHaveLength(0);
      expect(await auditRows(ws, table, id)).toContain("delete");
    }
    const kept = await pool.query("select contact_id, company_id from deals where id = $1", [deal]);
    expect(kept.rows).toEqual([{ contact_id: null, company_id: null }]);
    expect(await auditRows(ws, "contacts", contact)).toContain("delete");
    expect(await auditRows(ws, "companies", company)).toContain("delete");
  });
});
