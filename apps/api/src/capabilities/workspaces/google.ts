import type { Hono } from "hono";
import type pg from "pg";
import type { SessionConfig } from "./session";

export type GoogleConfig = { clientId: string; clientSecret: string; publicUrl: string };
// Stub type: the developer replaces it with jose's JWTVerifyGetKey once `jose` is installed.
export type GoogleKeys = (...args: never[]) => Promise<unknown>;
export type GoogleDeps = { config: GoogleConfig | null; fetch: typeof fetch; keys: GoogleKeys };
export type GoogleClaims = { sub: string; email: string; email_verified?: boolean; name?: string };

export function loadGoogleConfig(_env: Record<string, string | undefined>): GoogleConfig | null {
  throw new Error("not implemented");
}

export async function verifyGoogleIdToken(
  _idToken: string,
  _opts: { clientId: string; nonce: string; keys: GoogleKeys },
): Promise<GoogleClaims> {
  throw new Error("not implemented");
}

export function googleRoutes(_pool: pg.Pool, _session: SessionConfig, _google: GoogleDeps): Hono {
  throw new Error("not implemented");
}
