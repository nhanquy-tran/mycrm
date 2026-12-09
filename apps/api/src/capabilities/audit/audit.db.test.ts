import { createHash, randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withAppRole, withWorkspace } from "../workspaces";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

async function failure(p: Promise<unknown>): Promise<{ code?: string; message: string } | undefined> {
  try {
    await p;
  } catch (e) {
    return e as { code?: string; message: string };
  }
  return undefined;
}

describe.skipIf(!enabled)("audit log (database)", () => {
  let pool: pg.Pool;
  const wsA = randomUUID();
  const wsB = randomUUID();
  const person = randomUUID();
  const emails: string[] = [];
  const extraWorkspaces: string[] = [];

  const events = async (workspaceId: string, where = "true", params: unknown[] = []) =>
    (
      await pool.query(
        `select id::text, workspace_id, actor_kind, actor_id, operation, table_name, row_id, changed_columns
         from audit_events where workspace_id = $1 and ${where} order by id`,
        [workspaceId, ...params],
      )
    ).rows;

  const newInvitation = async (workspaceId: string) => {
    const id = randomUUID();
    await pool.query("insert into invitations (id, workspace_id, email, role, token_hash) values ($1, $2, $3, 'member', $4)", [
      id,
      workspaceId,
      `${id}@t.test`,
      randomUUID(),
    ]);
    return id;
  };

  beforeAll(async () => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    await pool.query("insert into workspaces (id, name) values ($1, 'Audit A'), ($2, 'Audit B')", [wsA, wsB]);
    await pool.query("insert into users (id, email) values ($1, $2)", [person, `${person}@t.test`]);
    emails.push(`${person}@t.test`);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'admin')", [wsA, person]);
  });

  afterAll(async () => {
    if (!pool) return;
    // audit_events is append-only: its rows stay behind on purpose
    await pool.query("delete from workspaces where id = any($1)", [[wsA, wsB, ...extraWorkspaces]]);
    await pool.query("delete from users where email = any($1)", [emails]);
    await pool.end();
  });

  it("WSP-80 an update records the actor and changed columns", async () => {
    const inv = await newInvitation(wsA);
    await withWorkspace(
      pool,
      wsA,
      (c) => c.query("update invitations set revoked_at = now() where id = $1", [inv]),
      { kind: "person", id: person },
    );
    const rows = await events(wsA, "table_name = 'invitations' and row_id = $2 and operation = 'update'", [inv]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor_kind: "person",
      actor_id: person,
      operation: "update",
      table_name: "invitations",
      row_id: inv,
      changed_columns: ["revoked_at"],
    });
  });

  it("WSP-80 inserts and deletes are recorded", async () => {
    const user = randomUUID();
    emails.push(`${user}@t.test`);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      await c.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'viewer')", [wsA, user]);
      await c.query("delete from workspace_members where workspace_id = $1 and user_id = $2", [wsA, user]);
      await c.query("commit");
    } finally {
      c.release();
    }
    const rows = await events(wsA, "table_name = 'workspace_members' and row_id = $2", [user]);
    expect(rows.map((r) => [r.operation, r.actor_kind, r.actor_id])).toEqual([
      ["insert", "system", null],
      ["delete", "system", null],
    ]);
  });

  it("WSP-80 a first sign-in is recorded as system and still succeeds", async () => {
    const id = randomUUID();
    emails.push(`${id}@t.test`);
    const signedIn = await withAppRole(pool, async (c) => {
      await c.query("select set_config('app.mode', 'multi', true)");
      const r = await c.query("select user_id, workspace_id from sign_in_with_identity('google', $1, $2, $3)", [
        `sub-${id}`,
        `${id}@t.test`,
        "New Person",
      ]);
      return r.rows[0] as { user_id: string; workspace_id: string };
    });
    extraWorkspaces.push(signedIn.workspace_id);
    const rows = await events(signedIn.workspace_id, "operation = 'insert'");
    const byTable = Object.fromEntries(rows.map((r) => [r.table_name, r.actor_kind]));
    expect(byTable).toMatchObject({ workspaces: "system", workspace_members: "system" });
    expect(rows.every((r) => r.actor_id === null)).toBe(true);
  });

  it("WSP-81 the app role cannot update or delete events", async () => {
    await newInvitation(wsA);
    const [event] = await events(wsA);
    expect(event).toBeDefined();
    const upd = await failure(
      withWorkspace(pool, wsA, (c) => c.query("update audit_events set operation = 'delete' where id = $1", [event.id])),
    );
    const del = await failure(withWorkspace(pool, wsA, (c) => c.query("delete from audit_events where id = $1", [event.id])));
    expect(upd?.code).toBe("42501");
    expect(del?.code).toBe("42501");
    const after = await events(wsA, "id = $2::bigint", [event.id]);
    expect(after).toEqual([event]);
    for (const privilege of ["update", "delete", "truncate"]) {
      const r = await pool.query("select has_table_privilege('mycrm_app', 'audit_events', $1) as p", [privilege]);
      expect([privilege, r.rows[0].p]).toEqual([privilege, false]);
    }
  });

  it("WSP-81 the owner cannot rewrite history either", async () => {
    await newInvitation(wsA);
    const [event] = await events(wsA);
    expect(event).toBeDefined();
    const statements = [
      ["update", "update audit_events set operation = 'delete' where id = $1"],
      ["delete", "delete from audit_events where id = $1"],
    ] as const;
    for (const [label, text] of statements) {
      const err = await failure(pool.query(text, [event.id]));
      expect([label, err !== undefined]).toEqual([label, true]);
    }
    expect(await failure(pool.query("truncate audit_events"))).toBeDefined();
    expect(await events(wsA, "id = $2::bigint", [event.id])).toEqual([event]);
  });

  it("WSP-82 a missing or invalid actor fails closed (missing actor)", async () => {
    const id = randomUUID();
    const err = await failure(
      withWorkspace(pool, wsA, (c) =>
        c.query("insert into invitations (id, workspace_id, email, role, token_hash) values ($1, $2, $3, 'member', $4)", [
          id,
          wsA,
          `${id}@t.test`,
          randomUUID(),
        ]),
      ),
    );
    expect(err?.code).toBe("P0001");
    expect(err?.message).toContain("audit actor not set");
    expect((await pool.query("select id from invitations where id = $1", [id])).rows).toEqual([]);
    expect(await events(wsA, "row_id = $2", [id])).toEqual([]);
  });

  it("WSP-82 a missing or invalid actor fails closed (invalid actor)", async () => {
    const insert = (c: pg.PoolClient, id: string) =>
      c.query("insert into invitations (id, workspace_id, email, role, token_hash) values ($1, $2, $3, 'member', $4)", [
        id,
        wsA,
        `${id}@t.test`,
        randomUUID(),
      ]);
    const robotId = randomUUID();
    const noIdId = randomUUID();
    const robot = await failure(
      withWorkspace(pool, wsA, async (c) => {
        await c.query("select set_config('app.actor_kind', 'robot', true)");
        await c.query("select set_config('app.actor_id', $1, true)", [person]);
        await insert(c, robotId);
      }),
    );
    const noId = await failure(
      withWorkspace(pool, wsA, async (c) => {
        await c.query("select set_config('app.actor_kind', 'person', true)");
        await insert(c, noIdId);
      }),
    );
    expect(robot).toBeDefined();
    expect(noId).toBeDefined();
    for (const id of [robotId, noIdId]) {
      expect((await pool.query("select id from invitations where id = $1", [id])).rows).toEqual([]);
      expect(await events(wsA, "row_id = $2", [id])).toEqual([]);
    }
    // the helper itself refuses a malformed actor before taking a connection
    const bad = [
      { kind: "robot", id: person },
      { kind: "person", id: null },
      { kind: "person", id: "not-a-uuid" },
      { kind: "system", id: person },
    ];
    for (const actor of bad) {
      const err = await failure(withWorkspace(pool, wsA, async () => 1, actor as never));
      expect([JSON.stringify(actor), err !== undefined]).toEqual([JSON.stringify(actor), true]);
    }
  });

  it("WSP-83 an invitation insert stores no email or hash", async () => {
    const id = randomUUID();
    const hash = createHash("sha256").update(id).digest("hex");
    await withWorkspace(
      pool,
      wsA,
      (c) =>
        c.query("insert into invitations (id, workspace_id, email, role, token_hash) values ($1, $2, 'sam@example.com', 'member', $3)", [
          id,
          wsA,
          hash,
        ]),
      { kind: "person", id: person },
    );
    const raw = await pool.query("select to_jsonb(e) as j from audit_events e where workspace_id = $1 and row_id = $2", [wsA, id]);
    expect(raw.rows).toHaveLength(1);
    const json = JSON.stringify(raw.rows[0].j);
    expect(raw.rows[0].j.changed_columns).toEqual(expect.arrayContaining(["email", "token_hash"]));
    expect(json).not.toContain("sam@example.com");
    expect(json).not.toContain(hash);
  });

  it("WSP-84 another workspace and no workspace see nothing", async () => {
    expect((await events(wsA)).length).toBeGreaterThan(0);
    expect((await events(wsB)).length).toBeGreaterThan(0);
    const inB = await withWorkspace(pool, wsB, async (c) => (await c.query("select distinct workspace_id from audit_events")).rows);
    expect(inB).toEqual([{ workspace_id: wsB }]);
    const none = await withAppRole(pool, async (c) => (await c.query("select count(*)::int as n from audit_events")).rows[0].n);
    expect(none).toBe(0);
  });
});
