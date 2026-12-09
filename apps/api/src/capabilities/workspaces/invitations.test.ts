import type pg from "pg";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { loadSessionConfig, signValue } from "./index";

const secret = "t".repeat(40);
const PUBLIC_URL = "http://localhost:8090";
const CLIENT_ID = "client-123.apps.googleusercontent.com";
const session = loadSessionConfig({ SESSION_SECRET: secret, PUBLIC_URL });
const config = { clientId: CLIENT_ID, clientSecret: "shh", publicUrl: PUBLIC_URL };

const WS = "11111111-1111-4111-8111-111111111111";
const TOKEN = "A".repeat(43); // 32 random bytes in base64url are 43 characters
const INVITE = `${WS}.${TOKEN}`;

type Fake = { queries: { sql: string; params: unknown[] }[]; pool: pg.Pool };

// accept: what accept_invitation does when called; role: the role session_lookup returns
function fakePool(opts: { role?: string; accept?: () => unknown }): Fake {
  const queries: Fake["queries"] = [];
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("session_lookup")) {
        return { rows: [{ session_id: "s1", user_id: "u1", workspace_id: WS, role: opts.role ?? "admin" }], command: "SELECT" };
      }
      if (sql.includes("accept_invitation")) {
        const out = opts.accept?.();
        return { rows: out ? [out] : [], command: "SELECT" };
      }
      return { rows: [], command: sql.trim().split(/\s+/)[0]?.toUpperCase() ?? "" };
    },
    release: () => undefined,
  };
  return { queries, pool: { connect: async () => client } as unknown as pg.Pool };
}

const raises = (code: string) => () => {
  throw Object.assign(new Error(code), { code: "P0001" });
};

type KeyPair = Awaited<ReturnType<typeof generateKeyPair>>;
let good: KeyPair;
let keys: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  good = await generateKeyPair("RS256");
  keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(good.publicKey)), kid: "k1", alg: "RS256", use: "sig" }] });
});

const find = (res: Response, name: string) => res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
const pair = (setCookie: string) => setCookie.split(";")[0] ?? "";
const adminCookie = `mycrm_session=${signValue("any-token", secret)}`;

async function signInFromLink(fake: Fake, email: string, invite = INVITE) {
  let nonce = "";
  const idToken = async () =>
    new SignJWT({ nonce, email, email_verified: true, name: "Sam" })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer("https://accounts.google.com")
      .setAudience(CLIENT_ID)
      .setSubject("sub-sam")
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(good.privateKey);
  const fetcher = (async () => new Response(JSON.stringify({ id_token: await idToken() }), { status: 200 })) as unknown as typeof fetch;
  const app = createApp({
    dbReady: async () => true,
    workspaces: { pool: fake.pool, session },
    google: { config, fetch: fetcher, keys: keys as never },
  });
  const start = await app.request(`/auth/google/start?invite=${invite}`);
  const loc = new URL(start.headers.get("location") ?? "");
  nonce = loc.searchParams.get("nonce") ?? "";
  const oauth = pair(find(start, "mycrm_oauth") ?? "");
  return app.request(
    `/auth/google/callback?${new URLSearchParams({ code: "c", state: loc.searchParams.get("state") ?? "" })}`,
    { headers: { cookie: oauth } },
  );
}

const endsAt = (res: Response, error: string) => {
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toBe(`${PUBLIC_URL}/sign-in?error=${error}`);
  expect(find(res, "mycrm_session")).toBeUndefined();
};

const wroteMembership = (f: Fake) => f.queries.some((q) => /insert into (public\.)?(workspace_members|sessions)/i.test(q.sql));

describe("workspaces invitations", () => {
  it("WSP-40 member cannot invite and unknown roles are rejected", async () => {
    const post = (fake: Fake, body: unknown) =>
      createApp({ dbReady: async () => true, workspaces: { pool: fake.pool, session } }).request("/invitations", {
        method: "POST",
        headers: { cookie: adminCookie, "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    const asMember = fakePool({ role: "member" });
    expect((await post(asMember, { email: "sam@example.com", role: "member" })).status).toBe(403);

    const asAdmin = fakePool({ role: "admin" });
    expect((await post(asAdmin, { email: "sam@example.com", role: "owner" })).status).toBe(400);
    expect((await post(asAdmin, { email: "not-an-email", role: "member" })).status).toBe(400);

    expect(asMember.queries.concat(asAdmin.queries).some((q) => /insert into invitations/i.test(q.sql))).toBe(false);
  });

  it("WSP-41 a used link is refused", async () => {
    const fake = fakePool({ accept: raises("invite_invalid") });
    endsAt(await signInFromLink(fake, "sam@example.com"), "invite_invalid");
    expect(wroteMembership(fake)).toBe(false);

    // an invitation takes the place of sign_in_with_identity, and the plain token never reaches the database
    expect(fake.queries.some((q) => q.sql.includes("sign_in_with_identity"))).toBe(false);
    const call = fake.queries.find((q) => q.sql.includes("accept_invitation"));
    expect(call?.params[0]).toBe(WS);
    expect(call?.params).not.toContain(TOKEN);
    expect(String(call?.params[1])).toMatch(/^[0-9a-f]{64}$/);
  });

  it("WSP-42 expired or revoked link is refused like an unknown one", async () => {
    const results: (string | null)[] = [];
    for (const token of ["B".repeat(43), "C".repeat(43)]) {
      const fake = fakePool({ accept: raises("invite_invalid") });
      const res = await signInFromLink(fake, "sam@example.com", `${WS}.${token}`);
      endsAt(res, "invite_invalid");
      results.push(res.headers.get("location"));
    }
    expect(new Set(results).size).toBe(1);
  });

  it("WSP-42 a malformed invite parameter is refused before Google", async () => {
    const fake = fakePool({});
    const app = createApp({
      dbReady: async () => true,
      workspaces: { pool: fake.pool, session },
      google: { config, fetch: (async () => new Response("{}")) as unknown as typeof fetch, keys: keys as never },
    });
    for (const bad of ["not-a-uuid.x!y", `${WS}.x!y`, "not-a-uuid", `${WS}.`]) {
      const res = await app.request(`/auth/google/start?invite=${encodeURIComponent(bad)}`);
      expect([bad, res.status, res.headers.get("location")]).toEqual([bad, 302, `${PUBLIC_URL}/sign-in?error=invite_invalid`]);
      expect([bad, find(res, "mycrm_oauth")]).toEqual([bad, undefined]);
    }
  });

  it("WSP-43 forwarded link is refused for another email", async () => {
    const fake = fakePool({ accept: raises("invite_email_mismatch") });
    endsAt(await signInFromLink(fake, "kim@example.com"), "invite_email_mismatch");
    expect(wroteMembership(fake)).toBe(false);
  });

  it("WSP-46 accept fails and the invitation stays pending", async () => {
    const fake = fakePool({
      accept: () => {
        throw new Error("connection terminated");
      },
    });
    const res = await signInFromLink(fake, "sam@example.com");
    endsAt(res, "unavailable");
    expect(wroteMembership(fake)).toBe(false);
    expect(fake.queries.some((q) => q.sql.trim().toLowerCase() === "commit")).toBe(false);
  });
});
