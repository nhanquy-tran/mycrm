import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

type Page = { events: { id: string; occurredAt: string; actorKind: string; table: string }[]; nextCursor: string | null };

describe.skipIf(!enabled)("audit routes (database)", () => {
  let pool: pg.Pool;
  const ws = randomUUID();
  const admin = randomUUID();
  const actorP = randomUUID();
  let cookie = "";

  const get = async (app: ReturnType<typeof createApp>, path: string) => app.request(path, { headers: { cookie } });

  beforeAll(async () => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    await pool.query("insert into workspaces (id, name) values ($1, 'Audit routes')", [ws]);
    await pool.query("insert into users (id, email) values ($1, $2)", [admin, `${admin}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'admin')", [ws, admin]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: admin, workspaceId: ws }, session));
    cookie = made.cookie.split(";")[0] ?? "";
    // setup left some system events; top up to exactly 30 system and 120 in total
    const have = await pool.query(
      "select count(*) filter (where actor_kind = 'system')::int as sys, count(*)::int as total from audit_events where workspace_id = $1",
      [ws],
    );
    const { sys, total } = have.rows[0] as { sys: number; total: number };
    await pool.query(
      `insert into audit_events (workspace_id, occurred_at, actor_kind, operation, table_name, row_id)
       select $1, now() - (g || ' seconds')::interval, 'system', 'update', 'workspaces', $1::uuid::text
       from generate_series(1, $2::int) g`,
      [ws, 30 - sys],
    );
    await pool.query(
      `insert into audit_events (workspace_id, occurred_at, actor_kind, actor_id, operation, table_name, row_id)
       select $1, now() - (g || ' seconds')::interval, 'person', $3, 'update', 'invitations', g::text
       from generate_series(1, $2::int) g`,
      [ws, 120 - (total + 30 - sys), actorP],
    );
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = $1", [ws]);
    await pool.query("delete from users where id = $1", [admin]);
    await pool.end();
  });

  it("WSP-86 filters and pages", async () => {
    const app = createApp({ dbReady: async () => true, workspaces: { pool, session } });
    const res1 = await get(app, "/audit?actorKind=system&limit=20");
    expect(res1.status).toBe(200);
    const p1 = (await res1.json()) as Page;
    expect(p1.events).toHaveLength(20);
    expect(p1.events.every((e) => e.actorKind === "system")).toBe(true);
    expect(p1.nextCursor).not.toBeNull();

    const res2 = await get(app, `/audit?actorKind=system&limit=20&before=${encodeURIComponent(p1.nextCursor ?? "")}`);
    expect(res2.status).toBe(200);
    const p2 = (await res2.json()) as Page;
    expect(p2.events).toHaveLength(10);
    expect(p2.nextCursor).toBeNull();

    const all = [...p1.events, ...p2.events];
    expect(new Set(all.map((e) => e.id)).size).toBe(30);
    const times = all.map((e) => Date.parse(e.occurredAt));
    expect([...times].sort((a, b) => b - a)).toEqual(times);

    // unfiltered: default page of 50 of the 120, never more than 100
    const def = (await (await get(app, "/audit")).json()) as Page;
    expect(def.events).toHaveLength(50);
    const max = (await (await get(app, "/audit?limit=100")).json()) as Page;
    expect(max.events).toHaveLength(100);

    const byTable = (await (await get(app, "/audit?table=invitations&limit=100")).json()) as Page;
    expect(byTable.events).toHaveLength(90);
    expect(byTable.events.every((e) => e.table === "invitations")).toBe(true);
  });
});
