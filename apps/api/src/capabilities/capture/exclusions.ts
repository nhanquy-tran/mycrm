import { Hono } from "hono";
import type pg from "pg";
import type { AppEnv } from "../../app";
import type { ExclusionStore } from "./exclusion-store";

export function exclusionRoutes(pool: pg.Pool, store: ExclusionStore): Hono<AppEnv> {
  void [pool, store];
  throw new Error("not implemented");
}
