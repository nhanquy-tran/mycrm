/* eslint-disable @typescript-eslint/no-unused-vars -- stub until implemented */
import type { Hono } from "hono";
import type pg from "pg";
import type { BackfillProgress } from "@mycrm/shared";
import type { AppEnv } from "../../app";

export type Who = { workspaceId: string; userId: string };
export type BackfillDeps = { pool: pg.Pool; now?: () => Date };
export type BackfillTickDeps = {
  pool: pg.Pool;
  encryptionKey: Buffer;
  google: { clientId: string; clientSecret: string };
  fetch: typeof fetch;
};

export async function startBackfill(_pool: pg.Pool, _who: Who, _now?: () => Date): Promise<BackfillProgress> {
  throw new Error("not implemented");
}

export function backfillRoutes(_deps: BackfillDeps): Hono<AppEnv> {
  throw new Error("not implemented");
}

export async function runBackfillTick(_deps: BackfillTickDeps): Promise<void> {
  throw new Error("not implemented");
}
