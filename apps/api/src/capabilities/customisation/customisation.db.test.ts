import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkAuditCoverage } from "../audit";
import { withAppRole, withWorkspace } from "../workspaces";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);
const TABLES = ["custom_field_definitions", "custom_field_values"];

describe.skipIf(!enabled)("customisation tables (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const workspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into workspaces (id, name) values ($1, 'Customisation tables')", [ws]);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, user]);
    return { ws, user };
  };

  const definition = async (ws: string, object: string, key: string) =>
    String(
      (
        await pool.query(
          "insert into custom_field_definitions (workspace_id, object, key, label, type) values ($1, $2, $3, $3, 'text') returning id",
          [ws, object, key],
        )
      ).rows[0].id,
    );

  const value = (ws: string, user: string, definitionId: string, recordId: string) =>
    pool.query(
      "insert into custom_field_values (workspace_id, definition_id, record_id, value, updated_by) values ($1, $2, $3, 'v', $4)",
      [ws, definitionId, recordId, user],
    );

  const remaining = async (ws: string) =>
    (await pool.query("select record_id from custom_field_values where workspace_id = $1", [ws])).rows.map((r: { record_id: string }) => r.record_id);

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

  it("CUS-01 both tables force RLS, carry grants and audit, and isolate workspaces", async () => {
    const a = await workspace();
    const b = await workspace();
    for (const x of [a, b]) {
      const def = await definition(x.ws, "contacts", "tier");
      await value(x.ws, x.user, def, randomUUID());
    }

    const flags = await pool.query(
      "select relname, relrowsecurity, relforcerowsecurity from pg_class where relname = any($1) and relkind = 'r'",
      [TABLES],
    );
    expect(flags.rows).toHaveLength(2);
    for (const r of flags.rows) expect([r.relname, r.relrowsecurity, r.relforcerowsecurity]).toEqual([r.relname, true, true]);

    const priv = async (table: string, p: string) =>
      (await pool.query("select has_table_privilege('mycrm_app', $1, $2) as ok", [table, p])).rows[0].ok as boolean;
    for (const t of TABLES) for (const p of ["select", "insert", "delete"]) expect(await priv(t, p), `${t} ${p}`).toBe(true);
    expect(await priv("custom_field_values", "update")).toBe(true);
    expect(await priv("custom_field_definitions", "update")).toBe(false);
    expect(await checkAuditCoverage(pool)).toEqual([]);

    await withWorkspace(pool, a.ws, async (c) => {
      for (const t of TABLES) {
        const seen = await c.query(`select workspace_id from ${t}`);
        expect(seen.rows.map((r: { workspace_id: string }) => r.workspace_id), t).toEqual([a.ws]);
      }
    });

    await expect(
      withWorkspace(pool, a.ws, (c) =>
        c.query("insert into custom_field_definitions (workspace_id, object, key, label, type) values ($1, 'contacts', 'stolen', 'Stolen', 'text')", [b.ws]),
      ),
    ).rejects.toMatchObject({ code: "42501" });

    await withAppRole(pool, async (c) => {
      for (const t of TABLES) expect((await c.query(`select 1 from ${t}`)).rows, t).toHaveLength(0);
    });
  });

  it("CUS-08 deleting a contact, a company or a deal removes only its values", async () => {
    const { ws, user } = await workspace();
    const ids: Record<string, string[]> = { contacts: [], companies: [], deals: [] };
    const sql: Record<string, string> = {
      contacts: "insert into contacts (workspace_id, first_name) values ($1, 'Ada') returning id",
      companies: "insert into companies (workspace_id, name) values ($1, 'Acme ' || gen_random_uuid()::text) returning id",
      deals: "insert into deals (workspace_id, name) values ($1, 'Big deal') returning id",
    };
    for (const object of Object.keys(ids)) {
      const def = await definition(ws, object, "tier");
      for (let i = 0; i < 2; i++) {
        const id = String((await pool.query(sql[object] ?? "", [ws])).rows[0].id);
        ids[object]?.push(id);
        await value(ws, user, def, id);
      }
    }
    expect(await remaining(ws)).toHaveLength(6);

    await withWorkspace(
      pool,
      ws,
      async (c) => {
        for (const object of Object.keys(ids)) await c.query(`delete from ${object} where id = $1`, [ids[object]?.[0]]);
      },
      { kind: "person", id: user },
    );

    const left = (await remaining(ws)).sort();
    const kept = Object.values(ids).map((list) => list[1] ?? "").sort();
    expect(left).toEqual(kept);
  });
});
