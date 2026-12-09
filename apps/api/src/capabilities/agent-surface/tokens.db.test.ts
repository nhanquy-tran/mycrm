import { createHash, createHmac, randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type { AgentTokenView } from "@mycrm/shared";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withAppRole, withWorkspace } from "../workspaces";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);
const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

type Role = "admin" | "member" | "viewer";
type Page = { tokens: AgentTokenView[]; next: string | null };

describe.skipIf(!enabled)("agent tokens (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const addUser = async (ws: string, role: Role) => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, user, role]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return { user, cookie: made.cookie.split(";")[0] ?? "" };
  };
  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Agent tokens')", [ws]);
    return ws;
  };

  const appWith = (tokenPool: pg.Pool = pool) =>
    createApp({ dbReady: async () => true, workspaces: { pool, session }, agentTokens: { pool: tokenPool, session } });
  const call = (method: string, path: string, cookie: string, body?: unknown, app = appWith()) =>
    app.request(`/settings/agent-tokens${path}`, {
      method,
      headers: { cookie, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  // owner-side seed as the system so the audit trigger accepts it
  const owner = async <T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      const out = await fn(c);
      await c.query("commit");
      return out;
    } catch (err) {
      await c.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  };
  const seed = (ws: string, user: string, over: { revoked?: boolean } = {}) =>
    owner(async (c) => {
      const r = await c.query<{ id: string }>(
        `insert into agent_tokens (workspace_id, user_id, name, scopes, token_hash, prefix, expires_at, revoked_at)
         values ($1, $2, 'seeded', array['read'], $3, 'mcrm_at_seed', now() + interval '1 day',
                 case when $4::boolean then now() - interval '1 minute' end) returning id`,
        [ws, user, randomUUID(), over.revoked ?? false],
      );
      return r.rows[0]?.id ?? "";
    });
  const revokedAt = async (id: string) =>
    (await pool.query<{ r: Date | null }>("select revoked_at as r from agent_tokens where id = $1", [id])).rows[0]?.r ?? null;

  const asPerson = async (ws: string | null, user: string, sql: string, params: unknown[] = []) => {
    const run = async (c: pg.PoolClient) => {
      const r = await c.query(sql, params);
      return { rows: r.rows, count: r.rowCount ?? 0, code: undefined as string | undefined };
    };
    try {
      const actor = { kind: "person" as const, id: user };
      return await (ws ? withWorkspace(pool, ws, run, actor) : withAppRole(pool, run, actor));
    } catch (err) {
      return { rows: [], count: 0, code: (err as { code?: string }).code };
    }
  };
  const insertToken = (ws: string, user: string): [string, unknown[]] => [
    `insert into agent_tokens (workspace_id, user_id, name, scopes, token_hash, prefix, expires_at)
     values ($1, $2, 'n', array['read'], $3, 'mcrm_at_aaaa', now() + interval '1 day')`,
    [ws, user, randomUUID()],
  ];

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

  it("AGT-01 a created token is returned once and stored hashed", async () => {
    const ws = await newWorkspace();
    const member = await addUser(ws, "member");

    const res = await call("POST", "", member.cookie, { name: "claude", scopes: ["read", "draft"], expiresInDays: 30 });
    expect(res.status).toBe(201);
    const created = (await res.json()) as AgentTokenView & { secret: string };
    expect(created.secret).toMatch(/^mcrm_at_[A-Za-z0-9_-]{43}$/);
    expect(created).toMatchObject({ name: "claude", prefix: created.secret.slice(0, 12), revokedAt: null });
    expect([...created.scopes].sort()).toEqual(["draft", "read"]);
    // 30 days = 2592000000 ms between creation and expiry, within a minute of slack
    expect(Math.abs(Date.parse(created.expiresAt) - Date.parse(created.createdAt) - 30 * 86_400_000)).toBeLessThan(60_000);

    const stored = (await pool.query("select token_hash, prefix, user_id from agent_tokens where id = $1", [created.id])).rows[0];
    const keyed = createHmac("sha256", session.secret).update(`agent-token:${created.secret}`).digest("hex");
    expect(stored.token_hash).toBe(keyed);
    expect(stored.token_hash).not.toBe(created.secret);
    expect(stored.token_hash).not.toBe(createHash("sha256").update(created.secret).digest("hex"));
    expect(stored.prefix).toBe(created.secret.slice(0, 12));
    expect(stored.user_id).toBe(member.user);

    const listed = await call("GET", "", member.cookie);
    expect(listed.status).toBe(200);
    const text = await listed.text();
    expect(text).not.toContain(created.secret);
    expect(text).not.toContain(keyed);
    expect(text).not.toMatch(/secret|token_?hash/i);
    const page = JSON.parse(text) as Page;
    expect(page.tokens.map((t) => t.id)).toEqual([created.id]);
    expect(page.tokens[0]).toMatchObject({ name: "claude", prefix: created.prefix });
  });

  it("AGT-03 a member sees only their own tokens in pages", async () => {
    const ws = await newWorkspace();
    const first = await addUser(ws, "member");
    const second = await addUser(ws, "member");
    // 51 tokens, created_at one hour ago minus floor(i/3) seconds: groups of three share a timestamp, so the id breaks ties
    await owner((c) =>
      c.query(
        `insert into agent_tokens (workspace_id, user_id, name, scopes, token_hash, prefix, created_at, expires_at)
         select $1, $2, 'bulk ' || i, array['read'], gen_random_uuid()::text, 'mcrm_at_bulk',
                now() - interval '1 hour' - (i / 3) * interval '1 second', now() + interval '1 day'
           from generate_series(1, 51) i`,
        [ws, first.user],
      ),
    );

    const one = (await (await call("GET", "", first.cookie)).json()) as Page;
    expect(one.tokens).toHaveLength(50);
    expect(one.next).toEqual(expect.any(String));
    const two = (await (await call("GET", `?cursor=${encodeURIComponent(one.next ?? "")}`, first.cookie)).json()) as Page;
    expect(two.tokens).toHaveLength(1);
    expect(two.next).toBeNull();

    const all = [...one.tokens, ...two.tokens];
    expect(new Set(all.map((t) => t.id)).size).toBe(51);
    const times = all.map((t) => Date.parse(t.createdAt));
    expect(times).toEqual([...times].sort((a, b) => b - a));

    const other = (await (await call("GET", "", second.cookie)).json()) as Page;
    expect(other.tokens).toEqual([]);

    const bad = await call("GET", "?cursor=zzz", first.cookie);
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "invalid_cursor" });
  });

  it("AGT-04 revoke is guarded and scoped", async () => {
    const ws = await newWorkspace();
    const a = await addUser(ws, "member");
    const b = await addUser(ws, "member");
    const admin = await addUser(ws, "admin");
    const elsewhere = await addUser(await newWorkspace(), "admin");
    const token = await seed(ws, a.user);

    expect((await call("DELETE", `/${token}`, b.cookie)).status).toBe(404);
    expect((await call("DELETE", `/${token}`, elsewhere.cookie)).status).toBe(404);
    expect(await revokedAt(token)).toBeNull();

    expect((await call("DELETE", `/${token}`, a.cookie)).status).toBe(204);
    const first = await revokedAt(token);
    expect(first).toBeInstanceOf(Date);
    expect((await call("DELETE", `/${token}`, a.cookie)).status).toBe(204);
    expect(await revokedAt(token)).toEqual(first);

    const fresh = await seed(ws, a.user);
    expect((await call("DELETE", `/${fresh}`, admin.cookie)).status).toBe(204);
    expect(await revokedAt(fresh)).toBeInstanceOf(Date);

    // a spy on the tokens pool counts every connection or query the route opens
    let used = 0;
    const spy = new Proxy(pool, {
      get(target, prop) {
        const value: unknown = Reflect.get(target, prop);
        if (prop !== "connect" && prop !== "query") return value;
        return (...args: unknown[]) => {
          used += 1;
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    const bad = await call("DELETE", "/abc", a.cookie, undefined, appWith(spy));
    expect(bad.status).toBe(404);
    expect(used).toBe(0);
  });

  it("AGT-08 another workspace sees nothing and scopes cannot be widened", async () => {
    const wsA = await newWorkspace();
    const wsB = await newWorkspace();
    const m1 = await addUser(wsA, "member");
    const m2 = await addUser(wsA, "member");
    const admin = await addUser(wsA, "admin");
    const viewer = await addUser(wsA, "viewer");
    const outsider = await addUser(wsB, "member");
    const token = await seed(wsA, m1.user);
    const revoked = await seed(wsA, m1.user, { revoked: true });
    const future = await seed(wsA, m1.user);
    const own = await seed(wsA, m1.user);
    const byId = "select id from agent_tokens where id = $1";

    expect((await asPerson(wsB, outsider.user, byId, [token])).rows).toEqual([]);
    expect((await asPerson(null, m1.user, byId, [token])).rows).toEqual([]);

    expect((await asPerson(wsB, outsider.user, ...insertToken(wsA, outsider.user))).code).toBe("42501");
    expect((await asPerson(wsA, m2.user, ...insertToken(wsA, m1.user))).code).toBe("42501");
    expect((await asPerson(wsA, viewer.user, ...insertToken(wsA, viewer.user))).code).toBe("42501");
    expect((await asPerson(wsA, m1.user, ...insertToken(wsA, m1.user))).code).toBeUndefined();

    expect((await asPerson(wsA, m2.user, byId, [token])).rows).toEqual([]);
    const sneaky = await asPerson(wsA, m2.user, "update agent_tokens set revoked_at = now() where id = $1", [token]);
    expect(sneaky.count).toBe(0);
    expect(await revokedAt(token)).toBeNull();
    expect((await asPerson(wsA, admin.user, byId, [token])).rows).toHaveLength(1);

    expect((await asPerson(wsA, m1.user, "update agent_tokens set scopes = array['send'] where id = $1", [token])).code).toBe("42501");
    expect((await asPerson(wsA, m1.user, "update agent_tokens set user_id = $2 where id = $1", [token, m2.user])).code).toBe("42501");

    const before = await revokedAt(revoked);
    const unrevoke = await asPerson(wsA, m1.user, "update agent_tokens set revoked_at = null where id = $1", [revoked]);
    expect(unrevoke.count).toBe(0);
    expect(await revokedAt(revoked)).toEqual(before);

    const later = await asPerson(wsA, m1.user, "update agent_tokens set revoked_at = now() + interval '1 day' where id = $1", [future]);
    expect(later.code).toBe("42501");
    const ok = await asPerson(wsA, m1.user, "update agent_tokens set revoked_at = now() where id = $1", [own]);
    expect(ok.count).toBe(1);
  });
});
