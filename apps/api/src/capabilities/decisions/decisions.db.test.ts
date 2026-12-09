import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withAppRole, withWorkspace } from "../workspaces";
import { admit } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

describe.skipIf(!enabled)("decisions (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const newWorkspace = async () => {
    const ws = randomUUID();
    const user = randomUUID();
    workspaces.push(ws);
    users.push(user);
    await pool.query("insert into workspaces (id, name) values ($1, 'Decisions')", [ws]);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'admin')", [ws, user]);
    return { ws, user };
  };

  const person = (id: string) => ({ kind: "person" as const, id });
  const upsert = (c: pg.PoolClient, ws: string, user: string, actionClass: string, level: string) =>
    c.query(
      `insert into autonomy_settings (workspace_id, action_class, level, updated_by) values ($1, $2, $3, $4)
       on conflict (workspace_id, action_class) do update set level = excluded.level, updated_by = excluded.updated_by, updated_at = now()`,
      [ws, actionClass, level, user],
    );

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

  it("DEC-03 the database rejects a higher external send level", async () => {
    const { ws, user } = await newWorkspace();
    await expect(
      withWorkspace(pool, ws, (c) => upsert(c, ws, user, "external_send", "do_silently"), person(user)),
    ).rejects.toMatchObject({ code: "23514" });
    const left = await pool.query("select 1 from autonomy_settings where workspace_id = $1", [ws]);
    expect(left.rowCount).toBe(0);
  });

  it("DEC-05 a missing or different tenant refuses instead of using defaults", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    await withWorkspace(pool, a.ws, (c) => upsert(c, a.ws, a.user, "internal_write", "off"), person(a.user));
    const request = { workspaceId: a.ws, actor: { kind: "agent" as const, id: randomUUID() }, actionClass: "internal_write" };

    const unset = await withAppRole(pool, (c) => admit(c, request));
    const other = await withWorkspace(pool, b.ws, (c) => admit(c, request));
    const own = await withWorkspace(pool, a.ws, (c) => admit(c, request));
    expect(unset).toMatchObject({ decision: "refuse", reason: "workspace_mismatch" });
    expect(other).toMatchObject({ decision: "refuse", reason: "workspace_mismatch" });
    expect(own).toMatchObject({ decision: "refuse", level: "off" });
  });

  it("DEC-07 a PUT is stored, audited and repeatable", async () => {
    const { ws, user } = await newWorkspace();
    const put = (level: string) => withWorkspace(pool, ws, (c) => upsert(c, ws, user, "merge", level), person(user));
    await put("off");
    await put("off");
    await Promise.all([put("do_and_tell"), put("do_silently")]);
    await put("suggest");

    const rows = await pool.query("select level, updated_by from autonomy_settings where workspace_id = $1", [ws]);
    expect(rows.rows).toEqual([{ level: "suggest", updated_by: user }]);
    const audit = await pool.query(
      "select row_id, actor_kind, actor_id from audit_events where workspace_id = $1 and table_name = 'autonomy_settings'",
      [ws],
    );
    expect(audit.rows.length).toBeGreaterThan(0);
    for (const row of audit.rows) expect(row).toEqual({ row_id: "merge", actor_kind: "person", actor_id: user });
  });

  it("DEC-08 an unaudited write is rolled back", async () => {
    const { ws, user } = await newWorkspace();
    await expect(withWorkspace(pool, ws, (c) => upsert(c, ws, user, "merge", "off"))).rejects.toMatchObject({
      code: "P0001",
    });
    const left = await pool.query("select 1 from autonomy_settings where workspace_id = $1", [ws]);
    expect(left.rowCount).toBe(0);
  });

  it("DEC-09 another workspace and no tenant see nothing", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    await withWorkspace(pool, a.ws, (c) => upsert(c, a.ws, a.user, "merge", "off"), person(a.user));

    const asB = await withWorkspace(pool, b.ws, (c) => c.query("select 1 from autonomy_settings"));
    const unset = await withAppRole(pool, (c) => c.query("select 1 from autonomy_settings"));
    expect(asB.rowCount).toBe(0);
    expect(unset.rowCount).toBe(0);
    await expect(
      withWorkspace(pool, b.ws, (c) => upsert(c, a.ws, b.user, "stage_move", "off"), person(b.user)),
    ).rejects.toMatchObject({ code: "42501" });
  });
});
