import type { MiddlewareHandler } from "hono";
import type pg from "pg";
import type { WorkspaceRole } from "./context";

export type SessionConfig = { secret: string; ttlHours: number; secureCookie: boolean };
export type SessionContext = { sessionId: string; userId: string; workspaceId: string; role: WorkspaceRole };

export function loadSessionConfig(_env: Record<string, string | undefined>): SessionConfig {
  throw new Error("not implemented");
}

export function signValue(_value: string, _secret: string): string {
  throw new Error("not implemented");
}

export function verifySignedValue(_signed: string, _secret: string): string | null {
  throw new Error("not implemented");
}

export async function createSession(
  _client: pg.PoolClient,
  _who: { userId: string; workspaceId: string },
  _config: SessionConfig,
): Promise<{ cookie: string; expiresAt: Date }> {
  throw new Error("not implemented");
}

export function requireSession(_pool: pg.Pool, _config: SessionConfig): MiddlewareHandler {
  throw new Error("not implemented");
}
