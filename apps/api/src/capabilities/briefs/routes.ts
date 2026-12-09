import { Hono } from "hono";
import type pg from "pg";
import type { AiRouter } from "@mycrm/ai";

export type BriefDeps = { pool: pg.Pool; ai: AiRouter; now?: () => Date };

export function briefRoutes(deps: BriefDeps): Hono {
  void deps;
  throw new Error("not implemented");
}
