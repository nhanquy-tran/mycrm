import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type pg from "pg";
import { decryptSecret, encryptSecret } from "@mycrm/shared/secrets";
import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { loadSessionConfig, signValue } from "../workspaces";
import type { ConnectionStore, StoredConnection, Who } from "./index";
import type { MailboxDataFn } from "./types";

const SECRET = "t".repeat(40);
const PUBLIC_URL = "http://localhost:8090";
const sessionConfig = loadSessionConfig({ SESSION_SECRET: SECRET, PUBLIC_URL });
const key = randomBytes(32);
const config = { clientId: "client-123.apps.googleusercontent.com", clientSecret: "shh", publicUrl: PUBLIC_URL };
const GMAIL = "https://www.googleapis.com/auth/gmail.readonly";
const CAL = "https://www.googleapis.com/auth/calendar.readonly";
const aad = (who: Who) => `mailbox-refresh-token:${who.workspaceId}:${who.userId}`;

type Person = Who & { token: string; cookie: string };
const people: Person[] = [];
function person(workspaceId: string = randomUUID()): Person {
  const token = randomBytes(24).toString("base64url");
  const p = { workspaceId, userId: randomUUID(), token, cookie: `mycrm_session=${signValue(token, SECRET)}` };
  people.push(p);
  return p;
}

// answers the session lookup the middleware runs; everything else in the transaction is a no-op
const sessionHash = (token: string) => createHmac("sha256", SECRET).update(`session:${token}`).digest("hex");
const fakePool = {
  connect: async () => ({
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes("session_lookup")) {
        const p = people.find((x) => sessionHash(x.token) === params[0]);
        return { rows: p ? [{ session_id: randomUUID(), user_id: p.userId, workspace_id: p.workspaceId, role: "admin" }] : [] };
      }
      return { rows: [], command: sql.trim().toLowerCase() === "commit" ? "COMMIT" : undefined };
    },
    release: () => undefined,
  }),
} as unknown as pg.Pool;

function memoryStore(): ConnectionStore & { rows: Map<string, StoredConnection>; writes: number; purged: string[] } {
  const rows = new Map<string, StoredConnection>();
  const k = (w: Who) => `${w.workspaceId}:${w.userId}`;
  const store = {
    rows,
    writes: 0,
    get: async (w: Who) => rows.get(k(w)) ?? null,
    list: async (w: Who) => [...rows.entries()].filter(([id]) => id === k(w)).map(([, v]) => v),
    upsert: async (w: Who, r: { accountEmail: string; scopes: string[]; refreshTokenCiphertext: string }) => {
      store.writes += 1;
      rows.set(k(w), { provider: "google", status: "active", connectedAt: new Date(), ...r });
    },
    purged: [] as string[],
    remove: async (w: Who, purge?: MailboxDataFn) => {
      const row = rows.get(k(w));
      if (!row) return null;
      rows.delete(k(w));
      if (purge) await purge({} as pg.PoolClient, w.workspaceId, row.accountEmail);
      return row.accountEmail;
    },
  };
  return store;
}

type Call = { url: string; body: string; signal: boolean };
type Google = { calls: Call[]; fetch: typeof fetch; revoked: () => string[] };
const idToken = (claims: Record<string, unknown>) =>
  ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "sig"].join(".");
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function google(opts: { token?: () => Response | Promise<Response>; revoke?: number } = {}): Google {
  const calls: Call[] = [];
  const f = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = String(input);
    calls.push({ url, body: String(init?.body ?? ""), signal: Boolean(init?.signal) });
    if (url === "https://oauth2.googleapis.com/revoke") return new Response("{}", { status: opts.revoke ?? 200 });
    if (url === "https://oauth2.googleapis.com/token") {
      return (
        opts.token?.() ??
        json({
          access_token: "ya29.at-xyz",
          refresh_token: "1//rt-abc",
          scope: `openid email ${GMAIL} ${CAL}`,
          id_token: idToken({ email: "Owner@Example.com", email_verified: true }),
          expires_in: 3600,
        })
      );
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  return { calls, fetch: f as typeof fetch, revoked: () => calls.filter((c) => c.url.endsWith("/revoke")).map((c) => c.body) };
}

function build(g: Google, store = memoryStore(), withConnections = true, purgeMailboxData?: MailboxDataFn) {
  const app = createApp({
    dbReady: async () => true,
    workspaces: { pool: fakePool, session: sessionConfig },
    ...(withConnections
      ? {
          connections: {
            pool: fakePool,
            session: sessionConfig,
            encryptionKey: key,
            google: { config, fetch: g.fetch },
            store,
            ...(purgeMailboxData ? { purgeMailboxData } : {}),
          },
        }
      : {}),
  });
  return { app, store };
}

const cookieOf = (res: Response, name: string) => res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`)) ?? "";
async function start(app: ReturnType<typeof build>["app"], p: Person) {
  const res = await app.request("/connections/google/start", { headers: { cookie: p.cookie } });
  const location = new URL(res.headers.get("location") ?? "http://none.invalid/");
  const setCookie = cookieOf(res, "mycrm_connect");
  return { res, location, setCookie, state: location.searchParams.get("state") ?? "", cookie: `${p.cookie}; ${setCookie.split(";")[0]}` };
}
const callback = (app: ReturnType<typeof build>["app"], query: Record<string, string>, cookie: string) =>
  app.request(`/connections/google/callback?${new URLSearchParams(query)}`, { headers: { cookie } });
const result = (res: Response) => {
  expect(res.status).toBe(302);
  return res.headers.get("location");
};

describe("google connect", () => {
  it("ONB-01 start redirects with scopes, offline access and PKCE", async () => {
    const { app } = build(google());
    const u = person();
    const { res, location, setCookie } = await start(app, u);
    expect(res.status).toBe(302);
    expect(`${location.origin}${location.pathname}`).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    const q = location.searchParams;
    expect(q.get("scope")?.split(" ").sort()).toEqual(["email", "openid", GMAIL, CAL].sort());
    expect(q.get("access_type")).toBe("offline");
    expect(q.get("prompt")).toBe("consent");
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(q.get("code_challenge")).toBeTruthy();
    expect(q.get("redirect_uri")).toBe(`${PUBLIC_URL}/api/connections/google/callback`);
    expect(q.get("client_id")).toBe(config.clientId);
    expect(q.get("state")).toBeTruthy();
    expect(setCookie).toMatch(/Max-Age=600/i);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect((await app.request("/connections/google/start")).status).toBe(401);
  });

  it("ONB-02 mismatched state stores nothing", async () => {
    const g = google();
    const { app, store } = build(g);
    const u = person();
    const v = person(u.workspaceId);
    const mine = await start(app, u);
    const theirs = await start(app, v);
    const mismatch = await callback(app, { code: "c", state: "not-the-state" }, mine.cookie);
    const crossed = await callback(app, { code: "c", state: theirs.state }, `${u.cookie}; ${theirs.setCookie.split(";")[0]}`);
    const missing = await callback(app, { code: "c", state: mine.state }, u.cookie);
    for (const res of [mismatch, crossed, missing]) expect(result(res)).toBe(`${PUBLIC_URL}/settings/connections?error=invalid_request`);
    expect(g.calls).toHaveLength(0);
    expect(store.rows.size).toBe(0);
  });

  it("ONB-03 the refresh token is stored encrypted", async () => {
    const g = google();
    const { app, store } = build(g);
    const u = person();
    const s = await start(app, u);
    const res = await callback(app, { code: "auth-code", state: s.state }, s.cookie);
    expect(result(res)).toBe(`${PUBLIC_URL}/settings/connections?connected=google`);
    const row = store.rows.get(`${u.workspaceId}:${u.userId}`);
    expect(row?.accountEmail).toBe("owner@example.com");
    expect(row?.scopes).toEqual(expect.arrayContaining([GMAIL, CAL]));
    expect(row?.refreshTokenCiphertext).toMatch(/^v1\./);
    expect(row?.refreshTokenCiphertext).not.toContain("1//rt-abc");
    expect(row?.refreshTokenCiphertext).not.toContain("ya29.at-xyz");
    expect(decryptSecret(key, row?.refreshTokenCiphertext ?? "", aad(u))).toBe("1//rt-abc");
    const tokenCall = g.calls.find((c) => c.url === "https://oauth2.googleapis.com/token");
    expect(tokenCall?.body).toContain("code_verifier=");
    expect(tokenCall?.body).toContain("grant_type=authorization_code");
    expect(tokenCall?.signal).toBe(true);
  });

  it("ONB-04 calendar not granted", async () => {
    const g = google({
      token: () =>
        json({ access_token: "ya29.x", refresh_token: "1//rt-nocal", scope: `openid email ${GMAIL}`, id_token: idToken({ email: "o@example.com", email_verified: true }) }),
    });
    const { app, store } = build(g);
    const u = person();
    const s = await start(app, u);
    expect(result(await callback(app, { code: "c", state: s.state }, s.cookie))).toBe(`${PUBLIC_URL}/settings/connections?error=missing_scope`);
    expect(store.rows.size).toBe(0);
    expect(g.revoked()).toHaveLength(1);
    expect(g.revoked()[0]).toContain(encodeURIComponent("1//rt-nocal"));
  });

  it("ONB-05 token endpoint error and timeout", async () => {
    for (const token of [
      () => new Response("boom", { status: 500 }),
      () => Promise.reject(new DOMException("The operation timed out", "TimeoutError")),
      () => new Response("<html>not json</html>", { status: 200 }),
    ]) {
      const g = google({ token });
      const { app, store } = build(g);
      const u = person();
      const s = await start(app, u);
      expect(result(await callback(app, { code: "c", state: s.state }, s.cookie))).toBe(`${PUBLIC_URL}/settings/connections?error=provider_error`);
      expect(store.rows.size).toBe(0);
    }
  });

  it("ONB-07 list hides tokens and disconnect deletes even if revoke fails", async () => {
    const g = google({ revoke: 500 });
    const purgeCalls: string[] = [];
    // the purge runs inside the store's delete; the route reports its counts
    const { app, store } = build(g, memoryStore(), true, async (_c, ws, email) => {
      purgeCalls.push(`${ws}:${email}`);
      return { calendarEvents: 2, heldMail: 1, syncCursors: 2 };
    });
    const u = person();
    await store.upsert(u, { accountEmail: "owner@example.com", scopes: [GMAIL, CAL], refreshTokenCiphertext: encryptSecret(key, "1//rt-live", aad(u)) });
    const other = person();
    await store.upsert(other, { accountEmail: "other@example.com", scopes: [GMAIL, CAL], refreshTokenCiphertext: encryptSecret(key, "1//rt-other", aad(other)) });

    const listed = await app.request("/connections", { headers: { cookie: u.cookie } });
    expect(listed.status).toBe(200);
    const text = await listed.text();
    const items = JSON.parse(text) as Record<string, unknown>[];
    expect(items).toHaveLength(1);
    expect(Object.keys(items[0] ?? {}).sort()).toEqual(["accountEmail", "connectedAt", "provider", "scopes", "status"]);
    expect(text).not.toContain("1//rt");
    expect(text).not.toMatch(/ciphertext|v1\./i);

    const bare = await app.request("/connections/google", { method: "DELETE", headers: { cookie: u.cookie } });
    expect(bare.status).toBe(400);
    expect(await bare.json()).toEqual({ error: "confirmation_required" });
    expect(await store.get(u)).not.toBeNull();
    expect(purgeCalls).toHaveLength(0);

    const del = await app.request("/connections/google?confirm=true", { method: "DELETE", headers: { cookie: u.cookie } });
    expect(del.status).toBe(200);
    expect(await del.json()).toEqual({ revoked: false, purged: { calendarEvents: 2, heldMail: 1, syncCursors: 2 } });
    expect(purgeCalls).toEqual([`${u.workspaceId}:owner@example.com`]);
    expect(g.revoked()[0]).toContain(encodeURIComponent("1//rt-live"));
    expect(await store.get(u)).toBeNull();
    expect(await store.get(other)).not.toBeNull();
    expect((await app.request("/connections/google?confirm=true", { method: "DELETE", headers: { cookie: u.cookie } })).status).toBe(404);
    expect(purgeCalls).toHaveLength(1);
  });

  it("ONB-07 the connection routes answer through createApp with the connections deps", async () => {
    const u = person();
    const withDeps = build(google());
    const listed = await withDeps.app.request("/connections", { headers: { cookie: u.cookie } });
    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual([]);
    const without = build(google(), memoryStore(), false);
    expect((await without.app.request("/connections", { headers: { cookie: u.cookie } })).status).toBe(404);
  });
});
