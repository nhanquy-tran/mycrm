import { Hono } from "hono";
import type pg from "pg";
import type { AiRouter } from "@mycrm/ai";
import type { AppEnv } from "../../app";
import type { SessionConfig } from "../workspaces";

export type McpDeps = { pool: pg.Pool; session: SessionConfig; ai: AiRouter };

export function mcpRoutes(deps: McpDeps): Hono<AppEnv> {
  throw new Error(`not implemented (${typeof deps})`);
}
