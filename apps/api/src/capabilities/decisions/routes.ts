import { Hono } from "hono";
import type pg from "pg";

export function decisionsRoutes(_pool: pg.Pool): Hono {
  throw new Error("not implemented");
}
