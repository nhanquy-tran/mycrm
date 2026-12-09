import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withAppRole, withWorkspace } from "../workspaces";
import { getWorkspacePlan } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

describe.skipIf(!enabled)("plans (database)", () => {
  let pool: pg.Pool;
  const a = randomUUID();
  const b = randomUUID();
  const c = randomUUID();

  beforeAll(async () => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    await pool.query("insert into workspaces (id, name) values ($1, 'Plan new')", [c]);
    await pool.query("insert into workspaces (id, name, plan) values ($1, 'Plan A', 'pro'), ($2, 'Plan B', 'team')", [a, b]);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [[a, b, c]]);
    await pool.end();
  });

  it("PLN-05 new workspaces are free and bad values are rejected", async () => {
    const r = await pool.query<{ plan: string }>("select plan from workspaces where id = $1", [c]);
    expect(r.rows[0]?.plan).toBe("free");
    expect(await getWorkspacePlan(pool, c)).toBe("free");
    await expect(pool.query("update workspaces set plan = 'gold' where id = $1", [c])).rejects.toMatchObject({ code: "23514" });
  });

  it("PLN-06 a workspace reads only its own plan", async () => {
    expect(await getWorkspacePlan(pool, a)).toBe("pro");
    const seen = await withWorkspace(pool, a, async (cl) => (await cl.query<{ id: string }>("select id from workspaces")).rows.map((x) => x.id));
    expect(seen).toEqual([a]);
    const none = await withAppRole(pool, async (cl) => (await cl.query("select id from workspaces")).rowCount);
    expect(none).toBe(0);
  });

  it("PLN-07 the app role cannot change the plan", async () => {
    await expect(
      withWorkspace(pool, a, (cl) => cl.query("update workspaces set plan = 'team' where id = $1", [a])),
    ).rejects.toMatchObject({ code: "42501" });
    const r = await pool.query<{ plan: string }>("select plan from workspaces where id = $1", [a]);
    expect(r.rows[0]?.plan).toBe("pro");
  });
});
