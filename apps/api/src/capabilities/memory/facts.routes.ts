import { Hono } from "hono";
import type pg from "pg";
import type { AppEnv } from "../../app";

export function factsRoutes(_pool: pg.Pool): Hono<AppEnv> {
  throw new Error("not implemented");
}
