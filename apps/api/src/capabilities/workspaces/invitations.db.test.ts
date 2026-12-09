import { createHmac, randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import pg from "pg";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withAppRole, withWorkspace } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const secret = "t".repeat(40);
const PUBLIC_URL = "http://localhost:8090";
const CLIENT_ID = "client-123.apps.googleusercontent.com";
const session = loadSessionConfig({ SESSION_SECRET: secret, PUBLIC_URL });
const config = { clientId: CLIENT_ID, clientSecret: "shh", publicUrl: PUBLIC_URL };

const hashOf = (token: string) => createHmac("sha256", secret).update(`invite:${token}`).digest("hex");
const pair = (setCookie: string) => setCookie.split(";")[0] ?? "";
const find = (res: Response, name: string) => res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));

async function sqlState(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return undefined;
}

describe.skipIf(!enabled)("workspaces invitations (database)", () => {
  let pool: pg.Pool;
  let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];
  let keys: ReturnType<typeof createLocalJWKSet>;
  const workspaces: string[] = [];
  const emails: string[] = [];

  type Tenant = { ws: string; adminCookie: string; memberCookie: string };

  const tenant = async (): Promise<Tenant> => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Invites')", [ws]);
    const make = async (role: string) => {
      const id = randomUUID();
      const email = `${id}@t.test`;
      emails.push(email);
      await pool.query("insert into users (id, email) values ($1, $2)", [id, email]);
      await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, id, role]);
      const { cookie } = await withWorkspace(pool, ws, (c) => createSession(c, { userId: id, workspaceId: ws }, session));
      return pair(cookie);
    };
    return { ws, adminCookie: await make("admin"), memberCookie: await make("member") };
  };

  const appFor = (p: pg.Pool = pool, fetcher?: typeof fetch) =>
    createApp({
      dbReady: async () => true,
      workspaces: { pool: p, session },
      google: { config, fetch: fetcher ?? ((async () => new Response("{}")) as unknown as typeof fetch), keys: keys as never },
    });

  const fresh = () => {
    const email = `${randomUUID()}@t.test`;
    emails.push(email);
    return email;
  };

  const invite = async (t: Tenant, email: string, role = "member") => {
    const res = await appFor().request("/invitations", {
      method: "POST",
      headers: { cookie: t.adminCookie, "content-type": "application/json" },
      body: JSON.stringify({ email, role }),
    });
    const body = (await res.json()) as { id: string; link: string };
    const token = body.link.split("/").pop() ?? "";
    return { res, id: body.id, link: body.link, token };
  };

  const accept = (ws: string, token: string, email: string) =>
    withAppRole(pool, async (c) => {
      const r = await c.query("select user_id, workspace_id from accept_invitation($1, $2, 'google', $3, $4, 'Sam')", [
        ws,
        hashOf(token),
        `sub-${email}`,
        email,
      ]);
      return r.rows[0] as { user_id: string; workspace_id: string };
    });

  const row = async (id: string) =>
    (await pool.query("select * from invitations where id = $1", [id])).rows[0] as Record<string, unknown>;
  const memberships = async (ws: string, email: string) =>
    (
      await pool.query(
        "select m.role from workspace_members m join users u on u.id = m.user_id where m.workspace_id = $1 and u.email = $2",
        [ws, email],
      )
    ).rows;

  beforeAll(async () => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    const kp = await generateKeyPair("RS256");
    privateKey = kp.privateKey;
    keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(kp.publicKey)), kid: "k1", alg: "RS256", use: "sig" }] });
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.query(
      `delete from workspaces where id in (
         select m.workspace_id from workspace_members m join users u on u.id = m.user_id where u.email = any($1))`,
      [emails],
    );
    await pool.query("delete from users where email = any($1)", [emails]);
    await pool.end();
  });

  const googleFetch = (email: string, nonce: () => string) =>
    (async () =>
      new Response(
        JSON.stringify({
          id_token: await new SignJWT({ nonce: nonce(), email, email_verified: true, name: "Sam" })
            .setProtectedHeader({ alg: "RS256", kid: "k1" })
            .setIssuer("https://accounts.google.com")
            .setAudience(CLIENT_ID)
            .setSubject(`sub-${email}`)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey),
        }),
        { status: 200 },
      )) as unknown as typeof fetch;

  async function signInFromLink(t: Tenant, token: string, email: string, p: pg.Pool = pool) {
    let nonce = "";
    const app = appFor(p, googleFetch(email, () => nonce));
    const start = await app.request(`/auth/google/start?invite=${t.ws}.${token}`);
    const loc = new URL(start.headers.get("location") ?? "");
    nonce = loc.searchParams.get("nonce") ?? "";
    return {
      app,
      res: await app.request(
        `/auth/google/callback?${new URLSearchParams({ code: "c", state: loc.searchParams.get("state") ?? "" })}`,
        { headers: { cookie: pair(find(start, "mycrm_oauth") ?? "") } },
      ),
    };
  }

  it("WSP-40 admin creates an invitation and only the hash is stored", async () => {
    const t = await tenant();
    const email = fresh();
    const r = await invite(t, email.replace(/^./, (c) => c.toUpperCase()), "member");
    expect(r.res.status).toBe(201);
    expect(r.link).toMatch(new RegExp(`^${PUBLIC_URL}/invite/${t.ws}/[A-Za-z0-9_-]{43}$`));
    const stored = await row(r.id);
    expect(stored).toMatchObject({ workspace_id: t.ws, email, role: "member", token_hash: hashOf(r.token) });
    expect(JSON.stringify(stored)).not.toContain(r.token);
    // expires_at - created_at = 7 days = 604800 s
    const span = await pool.query("select extract(epoch from expires_at - created_at)::int as s from invitations where id = $1", [r.id]);
    expect(span.rows[0]).toEqual({ s: 604800 });

    const list = await appFor().request("/invitations", { headers: { cookie: t.adminCookie } });
    expect(list.status).toBe(200);
    const text = JSON.stringify(await list.json());
    expect(text).toContain(email);
    expect(text).not.toContain(r.token);
    expect(text).not.toContain(hashOf(r.token));
  });

  it("WSP-40 member cannot invite and unknown roles are rejected", async () => {
    const t = await tenant();
    const post = (cookie: string, role: string) =>
      appFor().request("/invitations", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ email: fresh(), role }),
      });
    expect((await post(t.memberCookie, "member")).status).toBe(403);
    expect((await post(t.adminCookie, "owner")).status).toBe(400);
    const n = await pool.query("select count(*)::int as n from invitations where workspace_id = $1", [t.ws]);
    expect(n.rows[0]).toEqual({ n: 0 });
  });

  it("WSP-41 a new person accepts and gets the invited role", async () => {
    const t = await tenant();
    const email = fresh();
    const r = await invite(t, email, "viewer");
    const { app, res } = await signInFromLink(t, r.token, email);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`${PUBLIC_URL}/`);
    const cookie = pair(find(res, "mycrm_session") ?? "");
    expect(cookie).not.toBe("");

    expect(await memberships(t.ws, email)).toEqual([{ role: "viewer" }]);
    const own = await pool.query(
      "select count(*)::int as n from workspace_members m join users u on u.id = m.user_id where u.email = $1",
      [email],
    );
    expect(own.rows[0]).toEqual({ n: 1 });
    const stored = await row(r.id);
    expect(stored.accepted_at).not.toBeNull();
    expect(stored.accepted_by).not.toBeNull();
    const me = (await (await app.request("/me", { headers: { cookie } })).json()) as { workspace: { id: string }; role: string };
    expect(me.workspace.id).toBe(t.ws);
    expect(me.role).toBe("viewer");
  });

  it("WSP-41 a used link is refused", async () => {
    const t = await tenant();
    const email = fresh();
    const r = await invite(t, email, "member");
    await accept(t.ws, r.token, email);
    expect(await sqlState(accept(t.ws, r.token, email))).toBe("P0001");
    const other = fresh();
    await expect(accept(t.ws, r.token, other)).rejects.toThrow(/invite_invalid/);
    expect(await memberships(t.ws, email)).toHaveLength(1);

    const again = await signInFromLink(t, r.token, email);
    expect(again.res.headers.get("location")).toBe(`${PUBLIC_URL}/sign-in?error=invite_invalid`);
    expect(find(again.res, "mycrm_session")).toBeUndefined();
  });

  it("WSP-42 expired or revoked link is refused like an unknown one", async () => {
    const t = await tenant();
    const a = fresh();
    const b = fresh();
    const expired = await invite(t, a);
    const revoked = await invite(t, b);
    await pool.query("update invitations set expires_at = now() - interval '1 minute' where id = $1", [expired.id]);
    const del = await appFor().request(`/invitations/${revoked.id}`, { method: "DELETE", headers: { cookie: t.adminCookie } });
    expect(del.status).toBe(204);

    for (const [token, email] of [
      [expired.token, a],
      [revoked.token, b],
      ["Z".repeat(43), fresh()],
    ] as const) {
      await expect(accept(t.ws, token, email)).rejects.toThrow(/invite_invalid/);
      expect(await memberships(t.ws, email)).toEqual([]);
    }
    const res = (await signInFromLink(t, revoked.token, b)).res;
    expect(res.headers.get("location")).toBe(`${PUBLIC_URL}/sign-in?error=invite_invalid`);
  });

  it("WSP-43 forwarded link is refused for another email", async () => {
    const t = await tenant();
    const sam = fresh();
    const kim = fresh();
    const r = await invite(t, sam, "member");
    await expect(accept(t.ws, r.token, kim)).rejects.toThrow(/invite_email_mismatch/);
    const users = await pool.query("select count(*)::int as n from users where email = $1", [kim]);
    expect(users.rows[0]).toEqual({ n: 0 });
    expect(await memberships(t.ws, kim)).toEqual([]);
    expect((await row(r.id)).accepted_at).toBeNull();

    const res = (await signInFromLink(t, r.token, kim)).res;
    expect(res.headers.get("location")).toBe(`${PUBLIC_URL}/sign-in?error=invite_email_mismatch`);
    expect(find(res, "mycrm_session")).toBeUndefined();
    // the right person can still use it, and an email check ignores case
    await accept(t.ws, r.token, sam.toUpperCase());
    expect(await memberships(t.ws, sam)).toEqual([{ role: "member" }]);
  });

  it("WSP-44 re-inviting revokes the earlier link", async () => {
    const t = await tenant();
    const email = fresh();
    const l1 = await invite(t, email, "member");
    const l2 = await invite(t, email, "admin");
    expect(l2.res.status).toBe(201);
    expect((await row(l1.id)).revoked_at).not.toBeNull();
    await expect(accept(t.ws, l1.token, email)).rejects.toThrow(/invite_invalid/);
    await accept(t.ws, l2.token, email);
    expect(await memberships(t.ws, email)).toEqual([{ role: "admin" }]);
  });

  it("WSP-44 two concurrent invitations leave one pending", async () => {
    const t = await tenant();
    const email = fresh();
    const insert = () =>
      withWorkspace(
        pool,
        t.ws,
        (c) =>
          c.query("insert into invitations (workspace_id, email, role, token_hash) values ($1, $2, 'member', $3)", [
            t.ws,
            email,
            randomUUID(),
          ]),
        { kind: "person", id: randomUUID() },
      );
    const results = await Promise.allSettled([insert(), insert()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect((failed.reason as { code?: string }).code).toBe("23505");
    const n = await pool.query(
      "select count(*)::int as n from invitations where workspace_id = $1 and email = $2 and accepted_at is null and revoked_at is null",
      [t.ws, email],
    );
    expect(n.rows[0]).toEqual({ n: 1 });
  });

  it("WSP-45 another workspace cannot see or change invitations", async () => {
    const a = await tenant();
    const b = await tenant();
    const r = await invite(a, fresh(), "member");

    const seen = await withWorkspace(pool, b.ws, (c) => c.query("select id from invitations where id = $1", [r.id]));
    expect(seen.rows).toEqual([]);
    const revoke = await withWorkspace(pool, b.ws, (c) =>
      c.query("update invitations set revoked_at = now() where id = $1", [r.id]),
    );
    expect(revoke.rowCount).toBe(0);
    expect((await row(r.id)).revoked_at).toBeNull();
    expect(
      await sqlState(withWorkspace(pool, b.ws, (c) => c.query("update invitations set role = 'admin' where id = $1", [r.id]))),
    ).toBe("42501");
    expect(
      await sqlState(
        withWorkspace(pool, b.ws, (c) =>
          c.query("insert into invitations (workspace_id, email, role, token_hash) values ($1, $2, 'member', $3)", [
            a.ws,
            fresh(),
            randomUUID(),
          ]),
        ),
      ),
    ).toBe("42501");
    // the owner of the workspace keeps no direct delete either
    expect(await sqlState(withWorkspace(pool, a.ws, (c) => c.query("delete from invitations where id = $1", [r.id])))).toBe("42501");
  });

  it("WSP-45 no workspace set sees no invitations", async () => {
    const t = await tenant();
    await invite(t, fresh(), "member");
    const r = await withAppRole(pool, (c) => c.query("select id from invitations"));
    expect(r.rows).toEqual([]);
  });

  it("WSP-46 accept fails and the invitation stays pending", async () => {
    const t = await tenant();
    const email = fresh();
    const r = await invite(t, email, "member");

    // the session insert fails after accept_invitation ran: the whole sign-in must roll back
    const failing = {
      connect: async () => {
        const client = await pool.connect();
        const query = client.query.bind(client) as (...a: unknown[]) => Promise<unknown>;
        (client as unknown as { query: unknown }).query = async (sql: unknown, ...rest: unknown[]) => {
          if (typeof sql === "string" && /insert into sessions/i.test(sql)) throw new Error("db down");
          return query(sql, ...rest);
        };
        return client;
      },
    } as unknown as pg.Pool;

    const { res } = await signInFromLink(t, r.token, email, failing);
    expect(res.headers.get("location")).toBe(`${PUBLIC_URL}/sign-in?error=unavailable`);
    expect(find(res, "mycrm_session")).toBeUndefined();
    expect(await memberships(t.ws, email)).toEqual([]);
    expect((await row(r.id)).accepted_at).toBeNull();
  });
});
