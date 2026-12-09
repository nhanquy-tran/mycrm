import { createHash } from "node:crypto";
import type pg from "pg";
import { SignJWT, createLocalJWKSet, errors, exportJWK, generateKeyPair } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { loadGoogleConfig, loadSessionConfig, signValue, verifySignedValue, verifyGoogleIdToken } from "./index";

const secret = "t".repeat(40);
const PUBLIC_URL = "http://localhost:8090";
const CLIENT_ID = "client-123.apps.googleusercontent.com";
const session = loadSessionConfig({ SESSION_SECRET: secret, PUBLIC_URL });
const config = { clientId: CLIENT_ID, clientSecret: "shh", publicUrl: PUBLIC_URL };

const downPool = {
  connect: async () => {
    throw new Error("db down");
  },
} as unknown as pg.Pool;

type KeyPair = Awaited<ReturnType<typeof generateKeyPair>>;
let good: KeyPair;
let other: KeyPair;
let keys: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  good = await generateKeyPair("RS256");
  other = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(good.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  keys = createLocalJWKSet({ keys: [jwk] });
});

type Claims = {
  iss?: string;
  aud?: string;
  nonce?: string;
  exp?: number;
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  signer?: "good" | "other";
};

async function mint(nonce: string, c: Claims = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    nonce: c.nonce ?? nonce,
    email: c.email ?? "ana@example.com",
    email_verified: c.email_verified ?? true,
    name: c.name ?? "Ana Lee",
  })
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer(c.iss ?? "https://accounts.google.com")
    .setAudience(c.aud ?? CLIENT_ID)
    .setSubject(c.sub ?? "sub-1")
    .setIssuedAt(now - 100)
    .setExpirationTime(c.exp ?? now + 3600)
    .sign(c.signer === "other" ? other.privateKey : good.privateKey);
}

type Fake = { calls: { url: string; body: string }[]; fetch: typeof fetch };
function fakeTokenEndpoint(respond: (url: string) => Response | Promise<Response>): Fake {
  const calls: Fake["calls"] = [];
  const f = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    calls.push({ url: String(input), body: String(init?.body ?? "") });
    return respond(String(input));
  };
  return { calls, fetch: f as typeof fetch };
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const appWith = (g: { config: typeof config | null; fetch: typeof fetch; keys?: unknown }, pool = downPool) =>
  createApp({
    dbReady: async () => true,
    workspaces: { pool, session },
    google: { config: g.config, fetch: g.fetch, keys: (g.keys ?? keys) as never },
  });

const cookiePair = (setCookie: string) => setCookie.split(";")[0] ?? "";
const setCookies = (res: Response) => res.headers.getSetCookie();
const find = (res: Response, name: string) => setCookies(res).find((c) => c.startsWith(`${name}=`));

async function begin(app: ReturnType<typeof appWith>) {
  const res = await app.request("/auth/google/start");
  const location = new URL(res.headers.get("location") ?? "");
  const setCookie = find(res, "mycrm_oauth") ?? "";
  return {
    res,
    location,
    setCookie,
    cookie: cookiePair(setCookie),
    state: location.searchParams.get("state") ?? "",
    nonce: location.searchParams.get("nonce") ?? "",
  };
}

const payloadOf = (cookie: string) => {
  const signed = cookie.slice("mycrm_oauth=".length);
  const value = verifySignedValue(signed, secret);
  if (value === null) throw new Error("bad signature");
  return JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
};

const callback = (app: ReturnType<typeof appWith>, query: Record<string, string>, cookie?: string) =>
  app.request(`/auth/google/callback?${new URLSearchParams(query)}`, cookie ? { headers: { cookie } } : undefined);

const redirectsTo = (res: Response, error: string) => {
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toBe(`${PUBLIC_URL}/sign-in?error=${error}`);
  expect(find(res, "mycrm_session")).toBeUndefined();
};

describe("workspaces google sign-in", () => {
  it("WSP-10 start redirects to Google with S256 code challenge, state and nonce and sets a signed transient cookie", async () => {
    const app = appWith({ config, fetch: fakeTokenEndpoint(() => json({})).fetch });
    const s = await begin(app);
    expect(s.res.status).toBe(302);
    expect(`${s.location.origin}${s.location.pathname}`).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    const q = s.location.searchParams;
    expect(q.get("redirect_uri")).toBe("http://localhost:8090/api/auth/google/callback");
    expect(q.get("scope")).toBe("openid email profile");
    expect(q.get("response_type")).toBe("code");
    expect(q.get("client_id")).toBe(CLIENT_ID);
    expect(q.get("code_challenge_method")).toBe("S256");
    const payload = payloadOf(s.cookie);
    // code_challenge = base64url(SHA-256(verifier))
    expect(q.get("code_challenge")).toBe(createHash("sha256").update(String(payload.verifier)).digest("base64url"));
    expect(q.get("state")).toBe(payload.state);
    expect(q.get("nonce")).toBe(payload.nonce);
    expect(s.setCookie).toMatch(/HttpOnly/i);
    expect(s.setCookie).toMatch(/Max-Age=600/i);
    expect(verifySignedValue(s.cookie.slice("mycrm_oauth=".length), secret)).not.toBeNull();
    const second = await begin(app);
    expect(second.state).not.toBe(s.state);
    expect(second.nonce).not.toBe(s.nonce);
  });

  it("WSP-11 start answers 503 when Google sign-in is not configured", async () => {
    expect(loadGoogleConfig({ GOOGLE_CLIENT_ID: "a", GOOGLE_CLIENT_SECRET: "", PUBLIC_URL })).toBeNull();
    expect(loadGoogleConfig({ GOOGLE_CLIENT_ID: "a", GOOGLE_CLIENT_SECRET: "b", PUBLIC_URL: "" })).toBeNull();
    expect(loadGoogleConfig({ GOOGLE_CLIENT_ID: "a", GOOGLE_CLIENT_SECRET: "b", PUBLIC_URL })).toEqual({
      clientId: "a",
      clientSecret: "b",
      publicUrl: PUBLIC_URL,
    });
    const app = appWith({ config: null, fetch: fakeTokenEndpoint(() => json({})).fetch });
    for (const path of ["/auth/google/start", "/auth/google/callback?code=x&state=y"]) {
      const res = await app.request(path);
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "sign_in_unavailable" });
      expect(res.headers.get("location")).toBeNull();
    }
  });

  it("WSP-12 a callback with a wrong state or a missing, tampered or expired transient cookie is rejected without a token exchange", async () => {
    const fake = fakeTokenEndpoint(() => json({}));
    const app = appWith({ config, fetch: fake.fetch });
    const s = await begin(app);

    const tampered = `${s.cookie.slice(0, -1)}${s.cookie.endsWith("A") ? "B" : "A"}`;
    const p = payloadOf(s.cookie);
    // exp 0 is in the past whether the unit is seconds or milliseconds
    const expiredValue = Buffer.from(JSON.stringify({ ...p, exp: 0 })).toString("base64url");
    const expired = `mycrm_oauth=${signValue(expiredValue, secret)}`;

    const cases: [string, Record<string, string>, string | undefined][] = [
      ["wrong state", { code: "c", state: "other-state" }, s.cookie],
      ["no cookie", { code: "c", state: s.state }, undefined],
      ["tampered cookie", { code: "c", state: s.state }, tampered],
      ["expired cookie", { code: "c", state: s.state }, expired],
      ["no code", { state: s.state }, s.cookie],
    ];
    for (const [label, query, cookie] of cases) {
      const res = await callback(app, query, cookie);
      expect([label, res.status, res.headers.get("location")]).toEqual([
        label,
        302,
        `${PUBLIC_URL}/sign-in?error=invalid_request`,
      ]);
      expect([label, find(res, "mycrm_session")]).toEqual([label, undefined]);
      expect([label, find(res, "mycrm_oauth")]).toEqual([label, expect.stringMatching(/Max-Age=0|Expires=/i)]);
    }
    expect(fake.calls).toHaveLength(0);
  });

  it("WSP-12 a callback with an error from Google redirects to sign-in as cancelled", async () => {
    const fake = fakeTokenEndpoint(() => json({}));
    const app = appWith({ config, fetch: fake.fetch });
    const s = await begin(app);
    const res = await callback(app, { error: "access_denied", state: s.state }, s.cookie);
    redirectsTo(res, "cancelled");
    expect(fake.calls).toHaveLength(0);
  });

  it("WSP-13 an ID token with the wrong audience, issuer, nonce, signer or an expired time is rejected", async () => {
    const now = Math.floor(Date.now() / 1000);
    const bad: [string, Claims][] = [
      ["audience", { aud: "someone-else" }],
      ["issuer", { iss: "https://evil.example.com" }],
      ["nonce", { nonce: "not-the-nonce" }],
      ["expired", { exp: now - 3600 }],
      ["signer", { signer: "other" }],
    ];
    for (const [label, claims] of bad) {
      const token = await mint("n-1", claims);
      const err = await verifyGoogleIdToken(token, { clientId: CLIENT_ID, nonce: "n-1", keys: keys as never }).then(
        () => null,
        (e: unknown) => e,
      );
      expect([label, err === null]).toEqual([label, false]);
    }
    const ok = await verifyGoogleIdToken(await mint("n-1"), { clientId: CLIENT_ID, nonce: "n-1", keys: keys as never });
    expect(ok.sub).toBe("sub-1");
    const bare = await verifyGoogleIdToken(await mint("n-1", { iss: "accounts.google.com" }), {
      clientId: CLIENT_ID,
      nonce: "n-1",
      keys: keys as never,
    });
    expect(bare.sub).toBe("sub-1");

    // the pool is down: reaching the database would answer "unavailable", so invalid_token proves no sign-in began
    for (const [label, claims] of bad) {
      let nonce = "";
      const fake = fakeTokenEndpoint(async () => json({ id_token: await mint(nonce, claims) }));
      const app = appWith({ config, fetch: fake.fetch });
      const s = await begin(app);
      nonce = s.nonce;
      const res = await callback(app, { code: "c", state: s.state }, s.cookie);
      expect([label, res.headers.get("location")]).toEqual([label, `${PUBLIC_URL}/sign-in?error=invalid_token`]);
      expect([label, find(res, "mycrm_session")]).toEqual([label, undefined]);
      expect(fake.calls).toHaveLength(1);
    }
  });

  it("WSP-14 an unverified Google email is rejected", async () => {
    let nonce = "";
    const fake = fakeTokenEndpoint(async () => json({ id_token: await mint(nonce, { email_verified: false }) }));
    const app = appWith({ config, fetch: fake.fetch });
    const s = await begin(app);
    nonce = s.nonce;
    redirectsTo(await callback(app, { code: "c", state: s.state }, s.cookie), "email_unverified");
  });

  it("WSP-19 a Google or database failure redirects to the sign-in page with an error and sets no session", async () => {
    const run = async (respond: () => Response) => {
      const app = appWith({ config, fetch: fakeTokenEndpoint(respond).fetch });
      const s = await begin(app);
      return callback(app, { code: "c", state: s.state }, s.cookie);
    };

    redirectsTo(await run(() => json({ error: "boom" }, 500)), "provider_error");
    redirectsTo(
      await run(() => {
        throw new DOMException("The operation timed out", "TimeoutError");
      }),
      "provider_error",
    );
    redirectsTo(await run(() => json({ access_token: "x" })), "provider_error");

    const failingKeys = async () => {
      throw new errors.JWKSTimeout();
    };
    let nonce = "";
    const fake = fakeTokenEndpoint(async () => json({ id_token: await mint(nonce) }));
    const app = appWith({ config, fetch: fake.fetch, keys: failingKeys });
    const s = await begin(app);
    nonce = s.nonce;
    redirectsTo(await callback(app, { code: "c", state: s.state }, s.cookie), "provider_error");

    // valid token, pool fails during sign_in_with_identity
    let n2 = "";
    const ok = fakeTokenEndpoint(async () => json({ id_token: await mint(n2) }));
    const app2 = appWith({ config, fetch: ok.fetch });
    const s2 = await begin(app2);
    n2 = s2.nonce;
    redirectsTo(await callback(app2, { code: "c", state: s2.state }, s2.cookie), "unavailable");
  });
});
