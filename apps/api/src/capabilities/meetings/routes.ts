import { Hono } from "hono";
import type pg from "pg";
import type { AppEnv } from "../../app";
import type { MeetingDeps } from "./store";

// stub: the developer implements the four transcript routes
export function meetingRoutes(pool: pg.Pool, deps: MeetingDeps = {}): Hono<AppEnv> {
  void pool;
  void deps;
  return new Hono<AppEnv>();
}
