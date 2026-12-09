import { Hono } from "hono";
import type pg from "pg";
import type { AppEnv } from "../../app";
import type { MemoryStore } from "./store";

export function factCorrectionRoutes(...args: [pool: pg.Pool, store?: MemoryStore]): Hono<AppEnv> {
  throw new Error(`not implemented (${args.length})`);
}
