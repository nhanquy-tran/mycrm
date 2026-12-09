import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import pg from "pg";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { loadSessionConfig, withAppRole, withWorkspace } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const secret = "t".repeat(40);
const PUBLIC_URL = "http://localhost:8090";
const CLIENT_ID = "client-123.apps.googleusercontent.com";
const session = loadSessionConfig({ SESSION_SECRET: secret, PUBLIC_URL });
const config = { clientId: CLIENT_ID, clientSecret: "shh", publicUrl: PUBLIC_URL };

async function sqlState(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return undefined;
}

const pair = (setCookie: string) => setCookie.split(";")[0] ?? "";

describe.skipIf(!enabled)("workspaces google sign-in database", () => {
  let pool: pg.Pool;
  let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];
  let keys: ReturnType<typeof createLocalJWKSet>;
  const subjects: string[] = [];
  const emails: string[] = [];

  const fresh = () => {
    const id = randomUUID();
    subjects.push(`sub-${id}`);
    emails.push(`${id}@t.test`);
    return { subject: `sub-${id}`, email: `${id}@t.test` };
  };

  const signIn = (subject: string, email: string, name: string | null) =>
    withAppRole(pool, async (c) => {
      await c.query("select set_config('app.mode', 'multi', true)");
      const r = await c.query("select user_id, workspace_id from sign_in_with_identity('google', $1, $2, $3)", [
        subject,
        email,
        name,
      ]);
      return r.rows[0] as { user_id: string; workspace_id: string };
    });

  const counts = async (subject: string) => {
    const r = await pool.query(
      `select
         (select count(*)::int from user_identities where subject = $1) as identities,
         (select count(*)::int from users u join user_identities i on i.user_id = u.id where i.subject = $1) as users,
         (select count(*)::int from workspace_members m join user_identities i on i.user_id = m.user_id where i.subject = $1) as memberships,
         (select count(distinct m.workspace_id)::int from workspace_members m join user_identities i on i.user_id = m.user_id where i.subject = $1) as workspaces`,
      [subject],
    );
    return r.rows[0] as { identities: number; users: number; memberships: number; workspaces: number };
  };

  beforeAll(async () => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    const pairKeys = await generateKeyPair("RS256");
    privateKey = pairKeys.privateKey;
    keys = createLocalJWKSet({
      keys: [{ ...(await exportJWK(pairKeys.publicKey)), kid: "k1", alg: "RS256", use: "sig" }],
    });
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query(
      `delete from workspaces where id in (
         select m.workspace_id from workspace_members m join users u on u.id = m.user_id where u.email = any($1))`,
      [emails],
    );
    await pool.query("delete from users where email = any($1)", [emails]);
    await pool.end();
  });

  it("WSP-15 first sign-in creates the user, a workspace and an admin membership", async () => {
    const a = fresh();
    const got = await signIn(a.subject, a.email, "Ana Lee");
    const user = (await pool.query("select id, email, display_name from users where id = $1", [got.user_id])).rows;
    expect(user).toEqual([{ id: got.user_id, email: a.email, display_name: "Ana Lee" }]);
    const ws = (await pool.query("select name from workspaces where id = $1", [got.workspace_id])).rows;
    expect(ws).toEqual([{ name: "Ana Lee's workspace" }]);
    const members = (
      await pool.query("select user_id, role from workspace_members where workspace_id = $1", [got.workspace_id])
    ).rows;
    expect(members).toEqual([{ user_id: got.user_id, role: "admin" }]);
    expect(await counts(a.subject)).toEqual({ identities: 1, users: 1, memberships: 1, workspaces: 1 });

    const b = { subject: fresh().subject, email: `bo-${randomUUID()}@example.com` };
    emails.push(b.email);
    const gotB = await signIn(b.subject, b.email, "   ");
    const rowB = (
      await pool.query(
        "select u.display_name, w.name from users u, workspaces w where u.id = $1 and w.id = $2",
        [gotB.user_id, gotB.workspace_id],
      )
    ).rows[0];
    expect(rowB).toEqual({ display_name: null, name: `${b.email.split("@")[0]}'s workspace` });
  });

  it("WSP-15 the app role cannot read or write identities", async () => {
    const a = fresh();
    const got = await signIn(a.subject, a.email, "Ana Lee");
    const read = await sqlState(withWorkspace(pool, got.workspace_id, (c) => c.query("select * from user_identities")));
    const write = await sqlState(
      withWorkspace(pool, got.workspace_id, (c) =>
        c.query("insert into user_identities (provider, subject, user_id, email) values ('google', $1, $2, 'x@t.test')", [
          `sub-${randomUUID()}`,
          got.user_id,
        ]),
      ),
    );
    expect(read).toBe("42501");
    expect(write).toBe("42501");
  });

  it("WSP-16 a returning user signs in to their existing workspace without a new one", async () => {
    const a = fresh();
    const first = await signIn(a.subject, a.email, "Ana Lee");
    const before = await counts(a.subject);
    const again = await signIn(a.subject, a.email, "A different name");
    expect(again).toEqual(first);
    expect(await counts(a.subject)).toEqual(before);
    const name = (await pool.query("select display_name from users where id = $1", [first.user_id])).rows[0];
    expect(name).toEqual({ display_name: "Ana Lee" });
  });

  it("WSP-17 two concurrent first sign-ins for one Google account create one user and one workspace", async () => {
    const a = fresh();
    const [x, y] = await Promise.all([signIn(a.subject, a.email, "Ana Lee"), signIn(a.subject, a.email, "Ana Lee")]);
    expect(x).toEqual(y);
    expect(await counts(a.subject)).toEqual({ identities: 1, users: 1, memberships: 1, workspaces: 1 });
  });

  it("WSP-18 a successful callback sets a session cookie and redirects to the app", async () => {
    const a = fresh();
    let nonce = "";
    const fakeFetch = (async () =>
      new Response(
        JSON.stringify({
          id_token: await new SignJWT({ nonce, email: a.email, email_verified: true, name: "Ana Lee" })
            .setProtectedHeader({ alg: "RS256", kid: "k1" })
            .setIssuer("https://accounts.google.com")
            .setAudience(CLIENT_ID)
            .setSubject(a.subject)
            .setIssuedAt()
            .setExpirationTime("1h")
            .sign(privateKey),
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch;
    const app = createApp({
      dbReady: async () => true,
      workspaces: { pool, session },
      google: { config, fetch: fakeFetch, keys: keys as never },
    });

    const signInOnce = async (existingSession?: string) => {
      const start = await app.request("/auth/google/start");
      const loc = new URL(start.headers.get("location") ?? "");
      nonce = loc.searchParams.get("nonce") ?? "";
      const oauth = pair(start.headers.getSetCookie().find((c) => c.startsWith("mycrm_oauth=")) ?? "");
      const cookie = existingSession ? `${oauth}; ${existingSession}` : oauth;
      return app.request(
        `/auth/google/callback?${new URLSearchParams({ code: "c", state: loc.searchParams.get("state") ?? "" })}`,
        { headers: { cookie } },
      );
    };
    const sessionCookie = (res: Response) =>
      pair(res.headers.getSetCookie().find((c) => c.startsWith("mycrm_session=")) ?? "");

    const first = await signInOnce();
    expect(first.status).toBe(302);
    expect(first.headers.get("location")).toBe(`${PUBLIC_URL}/`);
    const firstCookie = sessionCookie(first);
    expect(firstCookie).not.toBe("");
    expect((await app.request("/me", { headers: { cookie: firstCookie } })).status).toBe(200);

    const second = await signInOnce(firstCookie);
    expect(second.status).toBe(302);
    expect(second.headers.get("location")).toBe(`${PUBLIC_URL}/`);
    const secondCookie = sessionCookie(second);
    expect(secondCookie).not.toBe("");
    expect(secondCookie).not.toBe(firstCookie);

    const me = await app.request("/me", { headers: { cookie: secondCookie } });
    expect(me.status).toBe(200);
    const body = (await me.json()) as { user: { email: string }; role: string };
    expect(body.user.email).toBe(a.email);
    expect(body.role).toBe("admin");
    expect((await app.request("/me", { headers: { cookie: firstCookie } })).status).toBe(401);

    const rows = (
      await pool.query(
        `select s.revoked_at is not null as revoked from sessions s
         join users u on u.id = s.user_id where u.email = $1 order by s.created_at`,
        [a.email],
      )
    ).rows;
    expect(rows).toEqual([{ revoked: true }, { revoked: false }]);
    expect(await counts(a.subject)).toEqual({ identities: 1, users: 1, memberships: 1, workspaces: 1 });
  });
});
