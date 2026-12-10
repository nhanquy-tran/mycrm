import { randomBytes, randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import { decryptSecret, encryptSecret } from "@mycrm/shared/secrets";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";
import { purgeMailboxData } from "../capture";
import { removeProposalQuotes } from "../decisions";
import { removeQuotesForSources } from "../evidence";
import { readRefreshToken } from "./index";
import { createConnectionStore } from "./store";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const PUBLIC_URL = "http://localhost:8090";
const sessionConfig = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL });
const config = { clientId: "client-123.apps.googleusercontent.com", clientSecret: "shh", publicUrl: PUBLIC_URL };
const GMAIL = "https://www.googleapis.com/auth/gmail.readonly";
const CAL = "https://www.googleapis.com/auth/calendar.readonly";
const aad = (ws: string, user: string) => `mailbox-refresh-token:${ws}:${user}`;
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const idToken = (email: string) =>
  ["e30", Buffer.from(JSON.stringify({ email, email_verified: true })).toString("base64url"), "sig"].join(".");

describe.skipIf(!enabled)("mailbox connections (database)", () => {
  let pool: pg.Pool;
  const key = randomBytes(32);
  const workspaces: string[] = [];
  const users: string[] = [];
  const revoked: string[] = [];

  // the code sent to the token endpoint picks the refresh token it returns: code "x" -> "rt-x"
  const fetchStub = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const target = String(input);
    const body = new URLSearchParams(String(init?.body ?? ""));
    if (target.endsWith("/revoke")) {
      revoked.push(body.get("token") ?? "");
      return new Response("{}", { status: 200 });
    }
    return json({
      access_token: `ya29.at-${body.get("code")}`,
      refresh_token: `rt-${body.get("code")}`,
      scope: `openid email ${GMAIL} ${CAL}`,
      id_token: idToken("Owner@Example.com"),
    });
  }) as typeof fetch;

  const app = () =>
    createApp({
      dbReady: async () => true,
      workspaces: { pool, session: sessionConfig },
      connections: { pool, session: sessionConfig, encryptionKey: key, google: { config, fetch: fetchStub } },
    });

  const newUser = async (ws: string) => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, user]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, sessionConfig));
    return { user, cookie: made.cookie.split(";")[0] ?? "" };
  };
  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Connections')", [ws]);
    return { ws, ...(await newUser(ws)) };
  };

  const connect = async (a: ReturnType<typeof app>, who: { cookie: string }, code: string) => {
    const s = await a.request("/connections/google/start", { headers: { cookie: who.cookie } });
    const state = new URL(s.headers.get("location") ?? "").searchParams.get("state") ?? "";
    const mine = s.headers.getSetCookie().find((c) => c.startsWith("mycrm_connect="))?.split(";")[0] ?? "";
    return a.request(`/connections/google/callback?${new URLSearchParams({ code, state })}`, {
      headers: { cookie: `${who.cookie}; ${mine}` },
    });
  };

  const rowsOf = async (ws: string, user: string) =>
    (await pool.query("select * from mailbox_connections where workspace_id = $1 and user_id = $2", [ws, user])).rows;

  // owner-side seed as the system so the audit trigger accepts it
  const seed = async (ws: string, user: string, token: string, withKey = key) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      await c.query(
        `insert into mailbox_connections (workspace_id, user_id, provider, account_email, scopes, refresh_token_ciphertext)
         values ($1, $2, 'google', $3, array[$4, $5], $6)`,
        [ws, user, `${user}@t.test`, GMAIL, CAL, encryptSecret(withKey, token, aad(ws, user))],
      );
      await c.query("commit");
    } catch (err) {
      await c.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  };

  // runs sql as mycrm_app with the given context in its own transaction
  const asApp = async (ctx: { ws?: string; user?: string }, sql: string, params: unknown[] = []) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role mycrm_app");
      if (ctx.ws) await c.query("select set_config('app.workspace_id', $1, true)", [ctx.ws]);
      if (ctx.user) await c.query("select set_config('app.user_id', $1, true)", [ctx.user]);
      await c.query("select set_config('app.actor_kind', 'system', true)");
      const r = await c.query(sql, params);
      await c.query("rollback");
      return { rows: r.rows, count: r.rowCount ?? 0, code: undefined as string | undefined };
    } catch (e) {
      await c.query("rollback").catch(() => undefined);
      return { rows: [], count: 0, code: (e as { code?: string }).code };
    } finally {
      c.release();
    }
  };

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

  it("ONB-03 the stored token is ciphertext bound to the user and workspace", async () => {
    const { ws, user, cookie } = await newWorkspace();
    const res = await connect(app(), { cookie }, "abc");
    expect(res.headers.get("location")).toBe(`${PUBLIC_URL}/settings/connections?connected=google`);
    const rows = await rowsOf(ws, user);
    expect(rows).toHaveLength(1);
    const stored = String(rows[0].refresh_token_ciphertext);
    expect(rows[0].account_email).toBe("owner@example.com");
    expect(rows[0].scopes).toEqual(expect.arrayContaining([GMAIL, CAL]));
    expect(stored).toMatch(/^v1\./);
    expect(stored).not.toContain("rt-abc");
    expect(stored).not.toContain("ya29");
    expect(decryptSecret(key, stored, aad(ws, user))).toBe("rt-abc");
    expect(() => decryptSecret(key, stored, aad(ws, randomUUID()))).toThrow();
    expect(() => decryptSecret(key, stored, aad(randomUUID(), user))).toThrow();
  });

  it("CAP-73 reconnecting with another account deletes the old account's quotes", async () => {
    const { ws, user } = await newWorkspace();
    const who = { workspaceId: ws, userId: user };
    const row = (accountEmail: string) => ({
      accountEmail,
      scopes: [GMAIL, CAL],
      refreshTokenCiphertext: encryptSecret(key, `rt-${accountEmail}`, aad(ws, user)),
    });
    const purge = (client: pg.PoolClient, workspaceId: string, accountEmail: string) =>
      purgeMailboxData(client, workspaceId, accountEmail, { evidence: removeQuotesForSources, decisions: removeProposalQuotes });
    const store = createConnectionStore(pool);
    const quoteRow = async (value: string) =>
      (await pool.query("select value, quote, quote_removed_at from field_values where workspace_id = $1 and value = $2", [ws, value])).rows[0];
    const seedQuote = (value: string, sourceId: string, quote: string) =>
      pool.query(
        `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
         values ($1, 'contacts', $2, 'email', $3, 'message', $4, $5, 'test-model', 'extract-contact', 0.9)`,
        [ws, randomUUID(), value, sourceId, quote],
      );

    await store.upsert(who, row("a@x.test"), purge);
    await pool.query(
      `insert into capture_items (workspace_id, source_id, sender, subject, status, kind, released_at)
       values ($1, 'a@x.test:m1', 'ann@x.test', 'Done', 'released', 'business', now())`,
      [ws],
    );
    await seedQuote("value-a", "a@x.test:m1", "quote from a");
    await store.upsert(who, row("c@x.test"), purge);
    await seedQuote("value-c", "c@x.test:m1", "quote from c");

    expect((await rowsOf(ws, user)).map((r) => r.account_email)).toEqual(["c@x.test"]);
    const afterFirst = await quoteRow("value-a");
    expect(afterFirst).toMatchObject({ value: "value-a", quote: null });
    expect(afterFirst.quote_removed_at).not.toBeNull();

    await store.upsert(who, row("c@x.test"), purge);

    expect(await quoteRow("value-a")).toEqual(afterFirst);
    expect(await quoteRow("value-c")).toMatchObject({ quote: "quote from c", quote_removed_at: null });
  });

  it("ONB-06 reconnect replaces the token and revokes the superseded one", async () => {
    const { ws, user, cookie } = await newWorkspace();
    const a = app();
    await connect(a, { cookie }, "old");
    revoked.length = 0;
    await connect(a, { cookie }, "new");
    const rows = await rowsOf(ws, user);
    expect(rows).toHaveLength(1);
    expect(decryptSecret(key, String(rows[0].refresh_token_ciphertext), aad(ws, user))).toBe("rt-new");
    expect(revoked).toContain("rt-old");

    const race = await newWorkspace();
    await Promise.all([connect(a, race, "c1"), connect(a, race, "c2")]);
    const raced = await rowsOf(race.ws, race.user);
    expect(raced).toHaveLength(1);
    expect(["rt-c1", "rt-c2"]).toContain(decryptSecret(key, String(raced[0].refresh_token_ciphertext), aad(race.ws, race.user)));
  });

  it("ONB-08 other users, other workspaces and no context see nothing", async () => {
    const a = await newWorkspace();
    const w = await newUser(a.ws);
    const b = await newWorkspace();
    for (const [ws, user] of [[a.ws, a.user], [a.ws, w.user], [b.ws, b.user]] as const) await seed(ws, user, "rt-seed");

    const mine = await asApp({ ws: a.ws, user: a.user }, "select user_id from mailbox_connections");
    expect(mine.rows.map((r) => r.user_id)).toEqual([a.user]);
    const upd = await asApp({ ws: a.ws, user: a.user }, "update mailbox_connections set status = 'error' where user_id = $1", [w.user]);
    expect(upd.count).toBe(0);
    const ins = await asApp(
      { ws: a.ws, user: a.user },
      `insert into mailbox_connections (workspace_id, user_id, provider, account_email, scopes, refresh_token_ciphertext)
       values ($1, $2, 'google', 'x@t.test', array['s'], 'v1.a.b.c')`,
      [b.ws, b.user],
    );
    expect(ins.code).toBe("42501");
    const bare = await asApp({}, "select * from mailbox_connections");
    expect(bare.rows).toHaveLength(0);
    const noUser = await asApp({ ws: a.ws }, "select * from mailbox_connections");
    expect(noUser.rows).toHaveLength(0);
  });

  it("ONB-09 a wrong key marks the connection", async () => {
    const { ws, user } = await newWorkspace();
    await seed(ws, user, "rt-secret", randomBytes(32));
    await expect(readRefreshToken({ pool, encryptionKey: key }, { workspaceId: ws, userId: user })).rejects.toThrow();
    expect((await rowsOf(ws, user))[0].status).toBe("error");

    const fine = await newWorkspace();
    await seed(fine.ws, fine.user, "rt-fine");
    expect(await readRefreshToken({ pool, encryptionKey: key }, { workspaceId: fine.ws, userId: fine.user })).toBe("rt-fine");
  });
});
