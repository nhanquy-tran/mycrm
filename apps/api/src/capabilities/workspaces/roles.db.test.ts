import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const secret = "t".repeat(40);
const sessionConfig = () => loadSessionConfig({ SESSION_SECRET: secret, PUBLIC_URL: "http://localhost:8090" });

describe.skipIf(!enabled)("workspaces role checks (database)", () => {
  let pool: pg.Pool;
  const ws = randomUUID();
  const user = randomUUID();

  beforeAll(async () => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    await pool.query("insert into workspaces (id, name) values ($1, 'Roles')", [ws]);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, user]);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = $1", [ws]);
    await pool.query("delete from users where id = $1", [user]);
    await pool.end();
  });

  it("WSP-52 a demoted member loses write access on the next request", async () => {
    const app = createApp({
      dbReady: async () => true,
      workspaces: { pool, session: sessionConfig() },
      routes: (a) => {
        a.post("/widgets", (c) => c.json({ ok: true }));
      },
    });
    const { cookie } = await withWorkspace(pool, ws, (c) =>
      createSession(c, { userId: user, workspaceId: ws }, sessionConfig()),
    );
    const headers = { cookie: cookie.split(";")[0] ?? "" };

    const before = await app.request("/widgets", { method: "POST", headers });
    expect(before.status).toBe(200);

    await pool.query("update workspace_members set role = 'viewer' where workspace_id = $1 and user_id = $2", [ws, user]);

    const after = await app.request("/widgets", { method: "POST", headers });
    expect(after.status).toBe(403);
  });
});
