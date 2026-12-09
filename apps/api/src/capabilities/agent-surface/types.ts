import type pg from "pg";
import type { AgentScope } from "@mycrm/shared";
import type { AgentTokenActor } from "../decisions";
import type { SessionConfig } from "../workspaces";

export type AgentTokenDeps = { pool: pg.Pool; session: SessionConfig };

export type AgentAuthResult =
  | { kind: "ok"; workspaceId: string; userId: string; scopes: AgentScope[]; actor: AgentTokenActor }
  | { kind: "invalid" }
  | { kind: "unavailable" };
