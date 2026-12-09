import { Hono } from "hono";
import type pg from "pg";
import type { SessionConfig } from "../workspaces";

export type RateLimitDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number };
export type RateLimiter = { check: (key: string) => RateLimitDecision };
export type ApiV1Deps = { pool: pg.Pool; session: SessionConfig; limiter?: RateLimiter };
export type RateLimiterOptions = { limit: number; windowMs?: number; now?: () => number };

export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  throw new Error(`not implemented (limit ${options.limit})`);
}

export const openApiDocument: Record<string, unknown> = {};

export function apiV1Routes(deps: ApiV1Deps): Hono {
  throw new Error(`not implemented (${deps.session.secret.length})`);
}
