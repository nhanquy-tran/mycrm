import { createHmac } from "node:crypto";
import type pg from "pg";
import type { AgentScope } from "@mycrm/shared";
import { withAppRole, type SessionConfig } from "../workspaces";
import type { AgentAuthResult } from "./types";

export const TOKEN_PREFIX = "mcrm_at_";

export const hashAgentToken = (secret: string, key: string): string =>
  createHmac("sha256", key).update(`agent-token:${secret}`).digest("hex");

type LookupRow = { token_id: string; workspace_id: string; user_id: string; scopes: AgentScope[] };

export async function authenticateAgentToken(pool: pg.Pool, secret: string, config: SessionConfig): Promise<AgentAuthResult> {
  if (!secret.startsWith(TOKEN_PREFIX)) return { kind: "invalid" };
  try {
    const row = await withAppRole(pool, async (client) => {
      const r = await client.query<LookupRow>(
        "select token_id, workspace_id, user_id, scopes from agent_token_lookup($1)",
        [hashAgentToken(secret, config.secret)],
      );
      return r.rows[0];
    });
    if (!row) return { kind: "invalid" };
    return {
      kind: "ok",
      workspaceId: row.workspace_id,
      userId: row.user_id,
      scopes: row.scopes,
      actor: { kind: "agent_token", tokenId: row.token_id },
    };
  } catch {
    return { kind: "unavailable" };
  }
}
