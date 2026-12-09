import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createPool, migrate } from "@mycrm/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withAppRole, withWorkspace } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);
const migrations = fileURLToPath(new URL("../../../../../packages/db/migrations", import.meta.url));

type Who = { user_id: string; workspace_id: string };
type Failure = { code?: string; message: string };

async function failure(p: Promise<unknown>): Promise<Failure | undefined> {
  try {
    await p;
  } catch (e) {
    return e as Failure;
  }
  return undefined;
}

describe.skipIf(!enabled)("workspaces single-workspace mode (database)", () => {
  // the shared CI database already holds workspaces from other suites, so these run in a scratch database
  const scratch = `mycrm_single_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  let admin: pg.Pool;
  let pool: pg.Pool;

  const reset = async () => {
    await pool.query("truncate workspaces, users cascade");
  };

  const signIn = (mode: string | null, id: { subject: string; email: string }, name = "Ana Lee") =>
    withAppRole(pool, async (c) => {
      if (mode !== null) await c.query("select set_config('app.mode', $1, true)", [mode]);
      const r = await c.query("select user_id, workspace_id from sign_in_with_identity('google', $1, $2, $3)", [
        id.subject,
        id.email,
        name,
      ]);
      return r.rows[0] as Who;
    });

  const person = () => {
    const id = randomUUID();
    return { subject: `sub-${id}`, email: `${id}@t.test` };
  };

  const counts = async () =>
    (
      await pool.query(
        `select (select count(*)::int from users) as users,
                (select count(*)::int from user_identities) as identities,
                (select count(*)::int from workspaces) as workspaces,
                (select count(*)::int from workspace_members) as memberships,
                (select count(*)::int from sessions) as sessions`,
      )
    ).rows[0] as { users: number; identities: number; workspaces: number; memberships: number; sessions: number };

  beforeAll(async () => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    admin = createPool(url);
    await admin.query(`create database ${scratch}`);
    const u = new URL(url);
    u.pathname = `/${scratch}`;
    pool = createPool(u.toString());
    const client = new pg.Client({ connectionString: u.toString() });
    await client.connect();
    try {
      await migrate(client, migrations);
    } finally {
      await client.end();
    }
  });

  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query(`drop database if exists ${scratch} with (force)`);
      await admin.end();
    }
  });

  it("WSP-71 two new users in multi mode get two workspaces", async () => {
    await reset();
    await signIn("multi", person());
    const before = await counts();
    const a = await signIn("multi", person());
    const b = await signIn("multi", person());
    // one existing workspace + two new = 3
    expect((await counts()).workspaces).toBe(before.workspaces + 2);
    expect(a.workspace_id).not.toBe(b.workspace_id);
    for (const w of [a, b]) {
      const m = await pool.query("select user_id, role from workspace_members where workspace_id = $1", [w.workspace_id]);
      expect(m.rows).toEqual([{ user_id: w.user_id, role: "admin" }]);
    }
  });

  it("WSP-72 first sign-up owns the workspace", async () => {
    await reset();
    const got = await signIn("single", person());
    expect((await counts()).workspaces).toBe(1);
    const m = await pool.query("select user_id, role from workspace_members where workspace_id = $1", [got.workspace_id]);
    expect(m.rows).toEqual([{ user_id: got.user_id, role: "admin" }]);
  });

  it("WSP-72 two simultaneous first sign-ups create one workspace", async () => {
    await reset();
    const results = await Promise.allSettled([signIn("single", person()), signIn("single", person())]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const bad = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect((bad[0]?.reason as Failure).message).toBe("signups_closed");
    expect(await counts()).toEqual({ users: 1, identities: 1, workspaces: 1, memberships: 1, sessions: 0 });
    const roles = await pool.query("select role from workspace_members");
    expect(roles.rows).toEqual([{ role: "admin" }]);
  });

  it("WSP-73 a stranger is refused and nothing is created", async () => {
    await reset();
    await signIn("single", person());
    const before = await counts();
    const err = await failure(signIn("single", person()));
    expect(err?.code).toBe("P0001");
    expect(err?.message).toBe("signups_closed");
    expect(await counts()).toEqual(before);
  });

  it("WSP-73 a removed member cannot open a new workspace", async () => {
    await reset();
    const owner = person();
    const second = person();
    const first = await signIn("single", owner);
    await pool.query("delete from workspace_members where user_id = $1", [first.user_id]);
    const before = await counts();
    const err = await failure(signIn("single", owner));
    expect(err?.message).toBe("signups_closed");
    expect((await counts()).workspaces).toBe(1);
    expect(await counts()).toEqual(before);
    expect((await failure(signIn("single", second)))?.message).toBe("signups_closed");
  });

  it("WSP-73 members and invitees still get in", async () => {
    await reset();
    const owner = person();
    const first = await signIn("single", owner);
    const again = await signIn("single", owner);
    expect(again).toEqual(first);

    const invitee = person();
    const hash = randomUUID();
    await pool.query(
      "insert into invitations (workspace_id, email, role, token_hash) values ($1, $2, 'viewer', $3)",
      [first.workspace_id, invitee.email, hash],
    );
    const joined = await withWorkspace(pool, first.workspace_id, async (c) => {
      const r = await c.query("select user_id, workspace_id from accept_invitation($1, $2, 'google', $3, $4, $5)", [
        first.workspace_id,
        hash,
        invitee.subject,
        invitee.email,
        "Bo",
      ]);
      return r.rows[0] as Who;
    });
    expect(joined.workspace_id).toBe(first.workspace_id);
    const m = await pool.query("select role from workspace_members where user_id = $1", [joined.user_id]);
    expect(m.rows).toEqual([{ role: "viewer" }]);
    expect((await counts()).workspaces).toBe(1);
  });

  it("WSP-76 an unset mode refuses sign-in and creates nothing", async () => {
    await reset();
    const member = person();
    await signIn("multi", member);
    const before = await counts();
    for (const mode of [null, "", "solo"]) {
      const stranger = await failure(signIn(mode, person()));
      const known = await failure(signIn(mode, member));
      expect([mode, stranger?.code, stranger?.message]).toEqual([mode, "P0001", "mode_not_set"]);
      expect([mode, known?.code, known?.message]).toEqual([mode, "P0001", "mode_not_set"]);
    }
    expect(await counts()).toEqual(before);
  });
});
