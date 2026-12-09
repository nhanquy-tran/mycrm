import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import type pg from "pg";
import type { WorkspaceRole } from "@mycrm/shared";
import { withAppRole } from "./context";

export type SessionConfig = { secret: string; ttlHours: number; secureCookie: boolean };
export type SessionContext = { sessionId: string; userId: string; workspaceId: string; role: WorkspaceRole };

export const SESSION_COOKIE = "mycrm_session";

export function loadSessionConfig(env: Record<string, string | undefined>): SessionConfig {
  const secret = env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET must be set to at least 32 characters");
  return { secret, ttlHours: 168, secureCookie: (env.PUBLIC_URL ?? "").startsWith("https://") };
}

const mac = (secret: string, label: string, value: string) =>
  createHmac("sha256", secret).update(`${label}:${value}`);

export function signValue(value: string, secret: string): string {
  return `${value}.${mac(secret, "cookie", value).digest("base64url")}`;
}

export function verifySignedValue(signed: string, secret: string): string | null {
  const dot = signed.lastIndexOf(".");
  if (dot <= 0) return null;
  const value = signed.slice(0, dot);
  const given = Buffer.from(signed.slice(dot + 1));
  const expected = Buffer.from(mac(secret, "cookie", value).digest("base64url"));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return value;
}

export const hashToken = (token: string, secret: string): string => mac(secret, "session", token).digest("hex");

export const hashInviteToken = (token: string, secret: string): string => mac(secret, "invite", token).digest("hex");

export function clearedCookie(config: SessionConfig): string {
  const parts = [`${SESSION_COOKIE}=`, "Path=/", "Max-Age=0", "HttpOnly", "SameSite=Lax"];
  if (config.secureCookie) parts.push("Secure");
  return parts.join("; ");
}

export function tokenFromRequest(cookieHeader: string | undefined, config: SessionConfig): string | null {
  if (!cookieHeader) return null;
  const match = cookieHeader
    .split(";")
    .map((p) => p.trim())
    .find((p) => p.startsWith(`${SESSION_COOKIE}=`));
  if (!match) return null;
  return verifySignedValue(match.slice(SESSION_COOKIE.length + 1), config.secret);
}

export async function createSession(
  client: pg.PoolClient,
  who: { userId: string; workspaceId: string },
  config: SessionConfig,
): Promise<{ cookie: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + config.ttlHours * 3600 * 1000);
  await client.query("insert into sessions (workspace_id, user_id, token_hash, expires_at) values ($1, $2, $3, $4)", [
    who.workspaceId,
    who.userId,
    hashToken(token, config.secret),
    expiresAt,
  ]);
  const parts = [
    `${SESSION_COOKIE}=${signValue(token, config.secret)}`,
    "Path=/",
    `Max-Age=${config.ttlHours * 3600}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (config.secureCookie) parts.push("Secure");
  return { cookie: parts.join("; "), expiresAt };
}

export async function lookupSession(pool: pg.Pool, token: string, config: SessionConfig): Promise<SessionContext | null> {
  return withAppRole(pool, async (client) => {
    const r = await client.query("select session_id, user_id, workspace_id, role from session_lookup($1)", [
      hashToken(token, config.secret),
    ]);
    const row = r.rows[0];
    return row
      ? { sessionId: row.session_id, userId: row.user_id, workspaceId: row.workspace_id, role: row.role }
      : null;
  });
}

export function requireSession(pool: pg.Pool, config: SessionConfig): MiddlewareHandler {
  return async (c, next) => {
    const raw = getCookie(c, SESSION_COOKIE);
    const token = raw ? verifySignedValue(raw, config.secret) : null;
    if (!token) return c.json({ error: "unauthenticated" }, 401);
    let found: SessionContext | null;
    try {
      found = await lookupSession(pool, token, config);
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
    if (!found) return c.json({ error: "unauthenticated" }, 401);
    c.set("session", found);
    await next();
    return undefined;
  };
}
