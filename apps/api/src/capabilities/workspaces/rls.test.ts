import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withAppRole, withWorkspace } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

async function sqlState(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return undefined;
}

describe.skipIf(!enabled)("workspaces row-level security", () => {
  let pool: pg.Pool;
  const wsA = randomUUID();
  const wsB = randomUUID();
  const userU = randomUUID(); // member of A and B
  const userV = randomUUID(); // member of B only
  const userW = randomUUID(); // viewer of A, used by the write tests

  beforeAll(async () => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    await pool.query("insert into workspaces (id, name) values ($1, 'A'), ($2, 'B')", [wsA, wsB]);
    await pool.query(
      "insert into users (id, email) values ($1, $4), ($2, $5), ($3, $6)",
      [userU, userV, userW, `${userU}@t.test`, `${userV}@t.test`, `${userW}@t.test`],
    );
    await pool.query(
      `insert into workspace_members (workspace_id, user_id, role) values
       ($1, $3, 'admin'), ($2, $3, 'member'), ($2, $4, 'member'), ($1, $5, 'viewer')`,
      [wsA, wsB, userU, userV, userW],
    );
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [[wsA, wsB]]);
    await pool.query("delete from users where id = any($1)", [[userU, userV, userW]]);
    await pool.end();
  });

  it("WSP-01 migration creates the tables with forced row-level security", async () => {
    const rls = await pool.query(
      `select relname, relrowsecurity, relforcerowsecurity,
              has_table_privilege('mycrm_app', c.oid, 'select') as can_select
       from pg_class c
       where relnamespace = 'public'::regnamespace and relname in ('workspaces', 'users', 'workspace_members')
       order by relname`,
    );
    expect(rls.rows.map((r) => r.relname)).toEqual(["users", "workspace_members", "workspaces"]);
    for (const r of rls.rows) {
      expect(r.relrowsecurity).toBe(true);
      expect(r.relforcerowsecurity).toBe(true);
      expect(r.can_select).toBe(true);
    }
  });

  it("WSP-02 rejects a membership role other than admin, member or viewer", async () => {
    const code = await sqlState(
      pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'owner')", [wsB, userW]),
    );
    expect(code).toBe("23514");
  });

  it("WSP-02 rejects a second membership for the same user and workspace", async () => {
    const code = await sqlState(
      pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'viewer')", [wsA, userU]),
    );
    expect(code).toBe("23505");
  });

  it("WSP-03 denies reads from another workspace", async () => {
    const { ws, members } = await withWorkspace(pool, wsA, async (c) => ({
      ws: (await c.query("select id from workspaces")).rows,
      members: (await c.query("select workspace_id, user_id from workspace_members")).rows,
    }));
    expect(ws.map((r) => r.id)).toEqual([wsA]);
    expect(members.every((r) => r.workspace_id === wsA)).toBe(true);
    expect(members.map((r) => r.user_id).sort()).toEqual([userU, userW].sort());
  });

  it("WSP-03 queries inside the context helpers run as mycrm_app", async () => {
    const inWs = await withWorkspace(pool, wsA, async (c) => (await c.query("select current_user as u")).rows[0].u);
    const noWs = await withAppRole(pool, async (c) => (await c.query("select current_user as u")).rows[0].u);
    expect(inWs).toBe("mycrm_app");
    expect(noWs).toBe("mycrm_app");
  });

  it("WSP-01 mycrm_app is not a superuser, cannot bypass RLS and cannot write the tables", async () => {
    const role = await pool.query("select rolsuper, rolbypassrls from pg_roles where rolname = 'mycrm_app'");
    expect(role.rows).toEqual([{ rolsuper: false, rolbypassrls: false }]);
    for (const table of ["workspaces", "users", "workspace_members"]) {
      for (const privilege of ["insert", "update", "delete", "truncate"]) {
        const r = await pool.query("select has_table_privilege('mycrm_app', $1, $2) as p", [table, privilege]);
        expect([table, privilege, r.rows[0].p]).toEqual([table, privilege, false]);
      }
    }
  });

  it("WSP-04 app role cannot insert, update or delete tenancy rows", async () => {
    const newId = randomUUID();
    const statements: [string, string, unknown[]][] = [
      ["insert workspaces", "insert into workspaces (id, name) values ($1, 'X')", [newId]],
      ["update workspaces", "update workspaces set name = 'changed' where id = $1", [wsA]],
      ["delete workspaces", "delete from workspaces where id = $1", [wsA]],
      ["insert users", "insert into users (id, email) values ($1, $2)", [newId, `${newId}@t.test`]],
      ["update users", "update users set email = 'changed@t.test' where id = $1", [userU]],
      ["delete users", "delete from users where id = $1", [userU]],
      [
        "insert workspace_members",
        "insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')",
        [wsB, userW],
      ],
      [
        "update workspace_members",
        "update workspace_members set role = 'admin' where workspace_id = $1 and user_id = $2",
        [wsA, userW],
      ],
      ["delete workspace_members", "delete from workspace_members where workspace_id = $1 and user_id = $2", [wsA, userW]],
    ];
    for (const [label, text, params] of statements) {
      const code = await sqlState(withWorkspace(pool, wsA, (c) => c.query(text, params)));
      expect([label, code]).toEqual([label, "42501"]);
    }
    const role = await pool.query("select role from workspace_members where workspace_id = $1 and user_id = $2", [wsA, userW]);
    expect(role.rows[0].role).toBe("viewer");
    const ws = await pool.query("select id, name from workspaces where id = any($1) order by name", [[wsA, wsB]]);
    expect(ws.rows).toEqual([
      { id: wsA, name: "A" },
      { id: wsB, name: "B" },
    ]);
    const users = await pool.query("select count(*)::int as n from users where id = any($1) and email like '%@t.test'", [
      [userU, userV, userW],
    ]);
    expect(users.rows[0].n).toBe(3);
    const members = await pool.query("select count(*)::int as n from workspace_members where workspace_id = any($1)", [[wsA, wsB]]);
    expect(members.rows[0].n).toBe(4);
    const created = await pool.query("select count(*)::int as n from workspaces where id = $1", [newId]);
    expect(created.rows[0].n).toBe(0);
  });

  it("WSP-05 no workspace context returns no rows", async () => {
    const counts = await withAppRole(pool, async (c) => {
      const read = async () => [
        (await c.query("select count(*)::int as n from workspaces")).rows[0].n,
        (await c.query("select count(*)::int as n from users")).rows[0].n,
        (await c.query("select count(*)::int as n from workspace_members")).rows[0].n,
      ];
      const unset = await read();
      await c.query("select set_config('app.workspace_id', '', true)");
      return [unset, await read()];
    });
    expect(counts).toEqual([
      [0, 0, 0],
      [0, 0, 0],
    ]);
  });

  it("WSP-06 a user is visible only to workspaces they belong to", async () => {
    const ids = await withWorkspace(pool, wsA, async (c) => (await c.query("select id from users")).rows.map((r) => r.id));
    expect(ids).toContain(userU);
    expect(ids).not.toContain(userV);
  });

  it("WSP-07 workspace context does not leak to the next use of a pooled connection", async () => {
    const single = new pg.Pool({ connectionString: url, max: 1 });
    try {
      await withWorkspace(single, wsA, async (c) => (await c.query("select 1")).rows);
      const r = await single.query(
        "select current_setting('app.workspace_id', true) as ws, current_user as u",
      );
      expect(r.rows[0].ws ?? "").toBe("");
      expect(r.rows[0].u).not.toBe("mycrm_app");
    } finally {
      await single.end();
    }
  });

  it("WSP-07 workspace context does not leak after the callback throws", async () => {
    const single = new pg.Pool({ connectionString: url, max: 1 });
    try {
      await expect(withWorkspace(single, wsA, (c) => c.query("select 1/0"))).rejects.toBeInstanceOf(Error);
      const r = await single.query("select current_setting('app.workspace_id', true) as ws, current_user as u");
      expect(r.rows[0].ws ?? "").toBe("");
      expect(r.rows[0].u).not.toBe("mycrm_app");
    } finally {
      await single.end();
    }
  });
});
