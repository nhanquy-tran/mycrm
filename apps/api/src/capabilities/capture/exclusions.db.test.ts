import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withAppRole, withWorkspace } from "../workspaces";
import { pgExclusionStore } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const codeOf = (e: unknown) => (e as { code?: string }).code;

describe.skipIf(!enabled)("capture exclusions (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Exclusions')", [ws]);
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, user]);
    return { ws, user };
  };

  const seed = async (ws: string, kind: string, value: string) =>
    String(
      (await pool.query("insert into capture_exclusions (workspace_id, kind, value) values ($1, $2, $3) returning id", [ws, kind, value]))
        .rows[0].id,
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

  it("CAP-10 another workspace and no workspace see nothing", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const ruleA = await seed(a.ws, "domain", "a-only.test");
    const ruleB = await seed(b.ws, "domain", "b-only.test");
    const actor = { kind: "person" as const, id: a.user };

    const seen = await withWorkspace(pool, a.ws, async (c) => (await c.query("select id from capture_exclusions")).rows, actor);
    expect(seen.map((r) => r.id)).toEqual([ruleA]);

    const deleted = await withWorkspace(
      pool,
      a.ws,
      async (c) => (await c.query("delete from capture_exclusions where id = $1", [ruleB])).rowCount,
      actor,
    );
    expect(deleted).toBe(0);
    expect((await pool.query("select id from capture_exclusions where id = $1", [ruleB])).rowCount).toBe(1);

    const forged = await withWorkspace(
      pool,
      a.ws,
      (c) => c.query("insert into capture_exclusions (workspace_id, kind, value) values ($1, 'domain', 'forged.test')", [b.ws]),
      actor,
    ).then(
      () => null,
      codeOf,
    );
    expect(forged).toBe("42501");

    const unset = await withAppRole(pool, async (c) => (await c.query("select id from capture_exclusions")).rows, actor);
    expect(unset).toEqual([]);
  });

  it("CAP-11 an invalid kind fails and the value is normalized", async () => {
    const a = await newWorkspace();
    const actor = { kind: "person" as const, id: a.user };

    const bad = await withWorkspace(
      pool,
      a.ws,
      (c) => c.query("insert into capture_exclusions (workspace_id, kind, value) values ($1, 'topic', 'x')", [a.ws]),
      actor,
    ).then(
      () => null,
      codeOf,
    );
    expect(bad).toBe("23514");

    const store = pgExclusionStore(pool);
    const rule = await store.addExclusion(a.ws, a.user, { kind: "domain", value: "  Example.COM  " });
    expect(rule.kind).toBe("domain");
    expect(rule.value).toBe("example.com");
    const rows = (await pool.query("select kind, value from capture_exclusions where workspace_id = $1", [a.ws])).rows;
    expect(rows).toEqual([{ kind: "domain", value: "example.com" }]);

    expect((await store.listExclusions(a.ws)).map((r) => r.id)).toEqual([rule.id]);
    expect(await store.removeExclusion(a.ws, a.user, rule.id)).toBe(true);
    expect(await store.removeExclusion(a.ws, a.user, rule.id)).toBe(false);
  });

  it("CAP-12 two concurrent adds of the same rule keep one row", async () => {
    const a = await newWorkspace();
    const store = pgExclusionStore(pool);
    const results = await Promise.allSettled([
      store.addExclusion(a.ws, a.user, { kind: "domain", value: "example.com" }),
      store.addExclusion(a.ws, a.user, { kind: "domain", value: "example.com" }),
    ]);
    const failed = results.filter((r) => r.status === "rejected");
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(codeOf((failed[0] as PromiseRejectedResult).reason)).toBe("23505");
    const n = (await pool.query("select count(*)::int as n from capture_exclusions where workspace_id = $1", [a.ws])).rows[0].n;
    expect(n).toBe(1);
  });
});
