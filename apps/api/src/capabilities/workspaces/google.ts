import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import type pg from "pg";
import { withAppRole, withWorkspace } from "./context";
import { parseInvite } from "./invitations";
import { signInWithIdentity, type Mode } from "./mode";
import { createSession, hashInviteToken, lookupSession, signValue, tokenFromRequest, verifySignedValue, type SessionConfig } from "./session";

export type GoogleConfig = { clientId: string; clientSecret: string; publicUrl: string };
export type GoogleKeys = JWTVerifyGetKey;
export type GoogleDeps = { config: GoogleConfig | null; fetch: typeof fetch; keys: GoogleKeys };
export type GoogleClaims = { sub: string; email: string; email_verified?: boolean; name?: string };

type SignInError =
  | "cancelled"
  | "invalid_request"
  | "provider_error"
  | "invalid_token"
  | "email_unverified"
  | "invite_invalid"
  | "invite_email_mismatch"
  | "signups_closed"
  | "unavailable";

const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const OAUTH_COOKIE = "mycrm_oauth";
const OAUTH_TTL_SECONDS = 600;
const TOKEN_TIMEOUT_MS = 10_000;

export function loadGoogleConfig(env: Record<string, string | undefined>): GoogleConfig | null {
  const clientId = env.GOOGLE_CLIENT_ID;
  const clientSecret = env.GOOGLE_CLIENT_SECRET;
  const publicUrl = env.PUBLIC_URL;
  if (!clientId || !clientSecret || !publicUrl) return null;
  return { clientId, clientSecret, publicUrl };
}

export async function verifyGoogleIdToken(
  idToken: string,
  opts: { clientId: string; nonce: string; keys: GoogleKeys },
): Promise<GoogleClaims> {
  const { payload } = await jwtVerify(idToken, opts.keys, {
    algorithms: ["RS256"],
    issuer: ISSUERS,
    audience: opts.clientId,
    clockTolerance: 60,
  });
  if (typeof payload.nonce !== "string" || !safeEqual(payload.nonce, opts.nonce)) {
    throw new errors.JWTClaimValidationFailed("nonce mismatch", payload, "nonce", "check_failed");
  }
  if (typeof payload.sub !== "string" || payload.sub === "") {
    throw new errors.JWTClaimValidationFailed("sub missing", payload, "sub", "check_failed");
  }
  if (typeof payload.email !== "string") {
    throw new errors.JWTClaimValidationFailed("email missing", payload, "email", "check_failed");
  }
  const claims: GoogleClaims = { sub: payload.sub, email: payload.email, email_verified: payload.email_verified === true };
  if (typeof payload.name === "string") claims.name = payload.name;
  return claims;
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const random = (bytes: number) => randomBytes(bytes).toString("base64url");

function oauthCookie(value: string, maxAge: number, session: SessionConfig): string {
  const parts = [`${OAUTH_COOKIE}=${value}`, "Path=/", `Max-Age=${maxAge}`, "HttpOnly", "SameSite=Lax"];
  if (session.secureCookie) parts.push("Secure");
  return parts.join("; ");
}

type Transient = { state: string; nonce: string; verifier: string; invite: { workspaceId: string; token: string } | null };

function readTransient(raw: string | undefined, secret: string): Transient | null {
  if (!raw) return null;
  const value = verifySignedValue(raw, secret);
  if (value === null) return null;
  try {
    const p = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    if (
      typeof p.state !== "string" ||
      typeof p.nonce !== "string" ||
      typeof p.verifier !== "string" ||
      typeof p.exp !== "number" ||
      p.exp <= Date.now()
    ) {
      return null;
    }
    let invite: Transient["invite"] = null;
    if (p.invite !== undefined) {
      invite = typeof p.invite === "string" ? parseInvite(p.invite) : null;
      if (!invite) return null;
    }
    return { state: p.state, nonce: p.nonce, verifier: p.verifier, invite };
  } catch {
    return null;
  }
}

function classifyKeyError(err: unknown): SignInError {
  if (!(err instanceof errors.JOSEError)) return "provider_error";
  if (err.code === "ERR_JWKS_TIMEOUT" || err.code === "ERR_JOSE_GENERIC") return "provider_error";
  return "invalid_token";
}

export function googleRoutes(pool: pg.Pool, session: SessionConfig, google: GoogleDeps, mode: Mode = "multi"): Hono {
  const app = new Hono();
  const base = google.config?.publicUrl.replace(/\/+$/, "") ?? "";

  app.get("/auth/google/start", (c) => {
    const cfg = google.config;
    if (!cfg) return c.json({ error: "sign_in_unavailable" }, 503);
    const rawInvite = c.req.query("invite");
    if (rawInvite !== undefined && parseInvite(rawInvite) === null) {
      return c.redirect(`${base}/sign-in?error=invite_invalid`, 302);
    }
    const state = random(16);
    const nonce = random(16);
    const verifier = random(32);
    const exp = Date.now() + OAUTH_TTL_SECONDS * 1000;
    const payload = Buffer.from(
      JSON.stringify({ state, nonce, verifier, exp, ...(rawInvite === undefined ? {} : { invite: rawInvite }) }),
    ).toString("base64url");
    const query = new URLSearchParams({
      response_type: "code",
      client_id: cfg.clientId,
      redirect_uri: `${base}/api/auth/google/callback`,
      scope: "openid email profile",
      state,
      nonce,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      prompt: "select_account",
    });
    c.header("Set-Cookie", oauthCookie(signValue(payload, session.secret), OAUTH_TTL_SECONDS, session), { append: true });
    return c.redirect(`${AUTHORIZE_URL}?${query}`, 302);
  });

  app.get("/auth/google/callback", async (c) => {
    const cfg = google.config;
    if (!cfg) return c.json({ error: "sign_in_unavailable" }, 503);
    c.header("Set-Cookie", oauthCookie("", 0, session), { append: true });

    const fail = (code: SignInError, googleStatus?: number) => {
      console.warn(`google sign-in failed: ${code}${googleStatus === undefined ? "" : ` (google status ${googleStatus})`}`);
      return c.redirect(`${base}/sign-in?error=${code}`, 302);
    };

    if (c.req.query("error") !== undefined) return fail("cancelled");
    const transient = readTransient(getCookie(c, OAUTH_COOKIE), session.secret);
    const code = c.req.query("code");
    const state = c.req.query("state");
    if (!transient || !code || state === undefined || !safeEqual(state, transient.state)) {
      return fail("invalid_request");
    }

    let idToken: unknown;
    try {
      const res = await google.fetch(TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          redirect_uri: `${base}/api/auth/google/callback`,
          grant_type: "authorization_code",
          code_verifier: transient.verifier,
        }).toString(),
        signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
      });
      if (!res.ok) return fail("provider_error", res.status);
      idToken = ((await res.json()) as { id_token?: unknown }).id_token;
    } catch {
      return fail("provider_error");
    }
    if (typeof idToken !== "string" || idToken === "") return fail("provider_error");

    let claims: GoogleClaims;
    try {
      claims = await verifyGoogleIdToken(idToken, { clientId: cfg.clientId, nonce: transient.nonce, keys: google.keys });
    } catch (err) {
      return fail(classifyKeyError(err));
    }
    if (claims.email_verified !== true) return fail("email_unverified");

    try {
      const invite = transient.invite;
      const token = tokenFromRequest(c.req.header("cookie"), session);
      const previous = token ? await lookupSession(pool, token, session) : null;
      const issue = async (client: pg.PoolClient, who: { user_id: string; workspace_id: string }) => {
        if (previous && previous.workspaceId === who.workspace_id) {
          await client.query("update sessions set revoked_at = now() where id = $1 and revoked_at is null", [
            previous.sessionId,
          ]);
        }
        return createSession(client, { userId: who.user_id, workspaceId: who.workspace_id }, session);
      };

      let created: Awaited<ReturnType<typeof createSession>> | undefined;
      if (invite) {
        // accepting and signing in share one transaction: a failed session leaves the invitation pending
        created = await withWorkspace(pool, invite.workspaceId, async (client) => {
          const r = await client.query("select user_id, workspace_id from accept_invitation($1, $2, 'google', $3, $4, $5)", [
            invite.workspaceId,
            hashInviteToken(invite.token, session.secret),
            claims.sub,
            claims.email,
            claims.name ?? null,
          ]);
          const who = r.rows[0] as { user_id: string; workspace_id: string } | undefined;
          if (!who) throw new Error("accept_invitation returned no row");
          return issue(client, who);
        });
      } else {
        const who = await withAppRole(pool, (client) =>
          signInWithIdentity(client, mode, { subject: claims.sub, email: claims.email, name: claims.name ?? null }),
        );
        if (!who) return fail("unavailable");
        created = await withWorkspace(pool, who.workspace_id, (client) => issue(client, who));
      }
      c.header("Set-Cookie", created.cookie, { append: true });
    } catch (err) {
      const e = err as { code?: string; message?: string };
      if (e.code === "P0001") {
        if (transient.invite && (e.message === "invite_invalid" || e.message === "invite_email_mismatch")) {
          return fail(e.message);
        }
        if (!transient.invite && e.message === "signups_closed") return fail("signups_closed");
      }
      return fail("unavailable");
    }
    return c.redirect(`${base}/`, 302);
  });

  return app;
}
