import { Hono } from "hono";
import type pg from "pg";
import type { AgentScope } from "@mycrm/shared";
import type { AgentTokenActor } from "../decisions";
import type { SessionConfig } from "../workspaces";

export type AgentTokenDeps = { pool: pg.Pool; session: SessionConfig };

export type AgentAuthResult =
  | { kind: "ok"; workspaceId: string; userId: string; scopes: AgentScope[]; actor: AgentTokenActor }
  | { kind: "invalid" }
  | { kind: "unavailable" };

export function agentTokenRoutes(deps: AgentTokenDeps): Hono {
  throw new Error(`not implemented (${typeof deps})`);
}

export async function authenticateAgentToken(pool: pg.Pool, secret: string, config: SessionConfig): Promise<AgentAuthResult> {
  throw new Error(`not implemented (${typeof pool} ${typeof secret} ${typeof config})`);
}
