import type pg from "pg";
import {
  ACTION_CLASSES,
  DEFAULT_AUTONOMY,
  PLAN_MAX_EXTERNAL_SEND,
  type Actor,
  type ActionClass,
  type Admission,
  type AutonomyLevel,
} from "@mycrm/shared";
import { entitlements, parsePlan } from "../plans";
import { maxLevelFor } from "./plan-cap";

export type AgentTokenActor = { kind: "agent_token"; tokenId: string };
export type AdmitRequest = { workspaceId: string; actor: Actor | AgentTokenActor; actionClass: string };

type Row = {
  tenant: string | null;
  role: string | null;
  level: string | null;
  plan: string | null;
  token_id: string | null;
  token_live: boolean | null;
  token_scopes: string[] | null;
  member_since_after_token: boolean | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SCOPE_OF: Partial<Record<ActionClass, string>> = {
  read: "read",
  internal_write: "draft",
  record_create: "write",
  merge: "write",
  stage_move: "write",
  external_send: "send",
};

const refuse = (reason: string, level: AutonomyLevel | null = null): Admission => ({
  decision: "refuse",
  level,
  notify: false,
  reason,
});

function capLevel(actionClass: ActionClass, level: AutonomyLevel): AutonomyLevel {
  if (actionClass !== "external_send") return level;
  return level === "off" ? "off" : PLAN_MAX_EXTERNAL_SEND;
}

function byLevel(level: AutonomyLevel): Admission {
  if (level === "off") return refuse("level_off", level);
  if (level === "suggest") return { decision: "propose", level, notify: false, reason: "level_suggest" };
  return { decision: "run", level, notify: level === "do_and_tell", reason: `level_${level}` };
}

function personMay(role: string, actionClass: ActionClass): boolean {
  if (role === "admin") return true;
  if (role === "member") return actionClass !== "delete" && actionClass !== "settings";
  if (role === "viewer") return actionClass === "read";
  return false;
}

export async function admit(client: Pick<pg.PoolClient, "query">, request: AdmitRequest): Promise<Admission> {
  try {
    const actor = request.actor;
    const tokenId = actor.kind === "agent_token" && UUID.test(actor.tokenId) ? actor.tokenId : null;
    const { rows } = await client.query<Row>(
      `select nullif(current_setting('app.workspace_id', true), '') as tenant,
              m.role as role,
              (select level from autonomy_settings where workspace_id = $1 and action_class = $3) as level,
              (select plan from workspaces where id = $1) as plan,
              t.id as token_id,
              (t.revoked_at is null and t.expires_at > now()) as token_live,
              t.scopes as token_scopes,
              (t.created_at < m.created_at) as member_since_after_token
         from (select 1) one
         left join agent_tokens t on t.id = $4::uuid and t.workspace_id = $1
         left join workspace_members m on m.workspace_id = $1 and m.user_id = coalesce(t.user_id, $2::uuid)`,
      [request.workspaceId, actor.kind === "person" ? actor.id : null, request.actionClass, tokenId],
    );
    const row = rows[0];
    if (!row || row.tenant !== request.workspaceId) return refuse("workspace_mismatch");
    const actionClass = ACTION_CLASSES.find((c) => c === request.actionClass);
    if (!actionClass) return refuse("unknown_class");
    const stored = row.level as AutonomyLevel | null;
    let level = capLevel(actionClass, stored ?? DEFAULT_AUTONOMY[actionClass]);
    if (stored && level === "do_silently" && maxLevelFor(entitlements(parsePlan(row.plan))) !== "do_silently") {
      level = "do_and_tell";
    }

    if (actor.kind === "agent_token") {
      if (!row.token_id || !row.token_live) return refuse("token_invalid");
      if (!row.role || row.member_since_after_token) return refuse("not_a_member");
      const needed = SCOPE_OF[actionClass];
      if (!needed || !row.token_scopes?.includes(needed)) return refuse("scope");
      if (!personMay(row.role, actionClass)) return refuse("role");
      return byLevel(level);
    }
    if (actor.kind !== "person") return byLevel(level);
    if (!row.role) return refuse("not_a_member");
    if (!personMay(row.role, actionClass)) return refuse("role");
    if (actionClass === "external_send") return byLevel(level);
    return { decision: "run", level, notify: false, reason: "person" };
  } catch {
    return refuse("unavailable");
  }
}
