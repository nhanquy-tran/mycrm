import { createHmac, randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withAppRole, withWorkspace } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const secret = "t".repeat(40);
const httpConfig = () => loadSessionConfig({ SESSION_SECRET: secret, PUBLIC_URL: "http://localhost:8090" });
const httpsConfig = () => loadSessionConfig({ SESSION_SECRET: secret, PUBLIC_URL: "https://crm.example.test" });

const pair = (setCookie: string) => setCookie.split(";")[0] ?? "";
const tokenOf = (cookie: string) => {
  const value = pair(cookie).slice("mycrm_session=".length);
  return value.slice(0, value.lastIndexOf("."));
};
const hashOf = (cookie: string) => createHmac("sha256", secret).update(`session:${tokenOf(cookie)}`).digest("hex");

describe.skipIf(!enabled)("workspaces sessions", () => {
  let pool: pg.Pool;
  const wsA = randomUUID();
  const wsB = randomUUID();
  const userA = randomUUID(); // member of A
  const userB = randomUUID(); // admin of B

  const mk = (ws: string, user: string, cfg = httpConfig()) =>
    withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, cfg));
  const app = () => createApp({ dbReady: async () => true, workspaces: { pool, session: httpConfig() } });

  beforeAll(async () => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    await pool.query("insert into workspaces (id, name) values ($1, 'Acme'), ($2, 'Other')", [wsA, wsB]);
    await pool.query("insert into users (id, email, display_name) values ($1, $3, 'Ann'), ($2, $4, null)", [
      userA,
      userB,
      `${userA}@t.test`,
      `${userB}@t.test`,
    ]);
    await pool.query(
      "insert into workspace_members (workspace_id, user_id, role) values ($1, $3, 'member'), ($2, $4, 'admin')",
      [wsA, wsB, userA, userB],
    );
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [[wsA, wsB]]);
    await pool.query("delete from users where id = any($1)", [[userA, userB]]);
    await pool.end();
  });

  it("WSP-20 sessions are readable only in their own workspace", async () => {
    await mk(wsA, userA);
    await mk(wsB, userB);
    const rows = await withWorkspace(pool, wsA, async (c) => (await c.query("select workspace_id from sessions")).rows);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.workspace_id === wsA)).toBe(true);
  });

  it("WSP-20 no workspace context sees no sessions", async () => {
    await mk(wsA, userA);
    await mk(wsB, userB);
    const n = await withAppRole(pool, async (c) => (await c.query("select count(*)::int as n from sessions")).rows[0].n);
    expect(n).toBe(0);
  });

  it("WSP-21 a new session stores a keyed hash, never the raw token", async () => {
    const { cookie } = await mk(wsA, userA);
    const token = tokenOf(cookie);
    const r = await pool.query(
      "select s::text as row, extract(epoch from (expires_at - created_at))::int as secs from sessions s where token_hash = $1",
      [hashOf(cookie)],
    );
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].secs).toBe(604800); // 168 h * 3600 s
    expect(r.rows[0].row).not.toContain(token);
  });

  it("WSP-23 a valid session cookie reaches GET /me with the user, workspace and role", async () => {
    const { cookie } = await mk(wsA, userA);
    const res = await app().request("/me", { headers: { cookie: pair(cookie) } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      user: { id: userA, email: `${userA}@t.test`, displayName: "Ann" },
      workspace: { id: wsA, name: "Acme" },
      role: "member",
    });
  });

  it("WSP-23 the session cookie is HttpOnly, SameSite=Lax and Secure only over https", async () => {
    const http = (await mk(wsA, userA, httpConfig())).cookie;
    const https = (await mk(wsA, userA, httpsConfig())).cookie;
    for (const c of [http, https]) {
      expect(c.startsWith("mycrm_session=")).toBe(true);
      expect(c).toMatch(/HttpOnly/i);
      expect(c).toMatch(/SameSite=Lax/i);
      expect(c).toMatch(/Path=\//i);
      expect(c).toMatch(/Max-Age=604800/i);
    }
    expect(https).toMatch(/;\s*Secure/i);
    expect(http).not.toMatch(/;\s*Secure/i);
  });

  it("WSP-25 an expired session gets 401", async () => {
    const { cookie } = await mk(wsA, userA);
    await pool.query("update sessions set expires_at = now() - interval '1 minute' where token_hash = $1", [hashOf(cookie)]);
    const res = await app().request("/me", { headers: { cookie: pair(cookie) } });
    expect(res.status).toBe(401);
  });

  it("WSP-26 sign-out revokes the session and clears the cookie", async () => {
    const { cookie } = await mk(wsA, userA);
    const out = await app().request("/auth/sign-out", { method: "POST", headers: { cookie: pair(cookie) } });
    expect(out.status).toBe(204);
    const cleared = out.headers.get("set-cookie") ?? "";
    expect(cleared).toContain("mycrm_session=");
    expect(cleared).toMatch(/Max-Age=0/i);
    const r = await pool.query("select revoked_at from sessions where token_hash = $1", [hashOf(cookie)]);
    expect(r.rows[0].revoked_at).not.toBeNull();
    const me = await app().request("/me", { headers: { cookie: pair(cookie) } });
    expect(me.status).toBe(401);
  });

  it("WSP-27 a session whose membership was removed gets 401", async () => {
    const extra = randomUUID();
    await pool.query("insert into users (id, email) values ($1, $2)", [extra, `${extra}@t.test`]);
    try {
      await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'viewer')", [wsA, extra]);
      const { cookie } = await mk(wsA, extra);
      const before = await app().request("/me", { headers: { cookie: pair(cookie) } });
      expect(before.status).toBe(200);
      await pool.query("delete from workspace_members where workspace_id = $1 and user_id = $2", [wsA, extra]);
      const after = await app().request("/me", { headers: { cookie: pair(cookie) } });
      expect(after.status).toBe(401);
    } finally {
      await pool.query("delete from users where id = $1", [extra]);
    }
  });
});
