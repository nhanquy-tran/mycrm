import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { signValue, verifySignedValue, type SessionConfig } from "../workspaces";
import type { Who } from "./types";

export const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
export const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
export const CONNECT_COOKIE = "mycrm_connect";
export const CONNECT_TTL_SECONDS = 600;
const TOKEN_TIMEOUT_MS = 10_000;
const REVOKE_TIMEOUT_MS = 5_000;

export type ConnectError =
  | "cancelled"
  | "invalid_request"
  | "provider_error"
  | "missing_scope"
  | "no_refresh_token"
  | "invalid_token"
  | "unavailable";

export const random = (bytes: number) => randomBytes(bytes).toString("base64url");

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export const challengeOf = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

export function connectCookie(value: string, maxAge: number, session: SessionConfig): string {
  const parts = [`${CONNECT_COOKIE}=${value}`, "Path=/", `Max-Age=${maxAge}`, "HttpOnly", "SameSite=Lax"];
  if (session.secureCookie) parts.push("Secure");
  return parts.join("; ");
}

export function signTransient(t: { state: string; verifier: string } & Who, secret: string): string {
  const payload = { ...t, exp: Date.now() + CONNECT_TTL_SECONDS * 1000 };
  return signValue(Buffer.from(JSON.stringify(payload)).toString("base64url"), secret);
}

export type Transient = { state: string; verifier: string } & Who;

export function readTransient(raw: string | undefined, secret: string): Transient | null {
  if (!raw) return null;
  const value = verifySignedValue(raw, secret);
  if (value === null) return null;
  try {
    const p = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    if (
      typeof p.state !== "string" ||
      typeof p.verifier !== "string" ||
      typeof p.userId !== "string" ||
      typeof p.workspaceId !== "string" ||
      typeof p.exp !== "number" ||
      p.exp <= Date.now()
    ) {
      return null;
    }
    return { state: p.state, verifier: p.verifier, userId: p.userId, workspaceId: p.workspaceId };
  } catch {
    return null;
  }
}

export type Exchanged = { refreshToken: string; accessToken: string | null; scopes: string[]; email: string };
export type ExchangeResult = { ok: true; value: Exchanged } | { ok: false; error: ConnectError; revoke: string | null };

type Cfg = { clientId: string; clientSecret: string; publicUrl: string };

export async function exchangeCode(
  doFetch: typeof fetch,
  cfg: Cfg,
  redirectUri: string,
  code: string,
  verifier: string,
): Promise<ExchangeResult> {
  let body: Record<string, unknown>;
  try {
    const res = await doFetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: verifier,
      }).toString(),
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, error: "provider_error", revoke: null };
    const parsed: unknown = await res.json();
    if (typeof parsed !== "object" || parsed === null) return { ok: false, error: "provider_error", revoke: null };
    body = parsed as Record<string, unknown>;
  } catch {
    return { ok: false, error: "provider_error", revoke: null };
  }

  const refresh = typeof body.refresh_token === "string" && body.refresh_token !== "" ? body.refresh_token : null;
  const access = typeof body.access_token === "string" && body.access_token !== "" ? body.access_token : null;
  const revoke = refresh ?? access;
  const scopes = typeof body.scope === "string" ? body.scope.split(" ").filter(Boolean) : [];
  if (!scopes.includes(GMAIL_SCOPE) || !scopes.includes(CALENDAR_SCOPE)) return { ok: false, error: "missing_scope", revoke };
  if (!refresh) return { ok: false, error: "no_refresh_token", revoke };

  const email = emailFromIdToken(body.id_token);
  if (!email) return { ok: false, error: "invalid_token", revoke };
  return { ok: true, value: { refreshToken: refresh, accessToken: access, scopes, email } };
}

// the token came straight from Google's token endpoint over TLS, so the claims are trusted (OIDC code flow)
function emailFromIdToken(idToken: unknown): string | null {
  if (typeof idToken !== "string") return null;
  try {
    const claims = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
    if (typeof claims.email !== "string" || claims.email === "" || claims.email_verified !== true) return null;
    return claims.email.toLowerCase();
  } catch {
    return null;
  }
}

export async function revokeToken(doFetch: typeof fetch, token: string): Promise<boolean> {
  try {
    const res = await doFetch(REVOKE_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
      signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS),
    });
    if (!res.ok) console.warn(`google token revoke failed (status ${res.status})`);
    return res.ok;
  } catch {
    console.warn("google token revoke failed");
    return false;
  }
}
