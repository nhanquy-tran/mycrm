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

export type AgentTokenActor = { kind: "agent_token"; tokenId: string };
export type AdmitRequest = { workspaceId: string; actor: Actor | AgentTokenActor; actionClass: string };

type Row = { tenant: string | null; role: string | null; level: string | null };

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
    const { rows } = await client.query<Row>(
      `select nullif(current_setting('app.workspace_id', true), '') as tenant,
              (select role from workspace_members where workspace_id = $1 and user_id = $2) as role,
              (select level from autonomy_settings where workspace_id = $1 and action_class = $3) as level`,
      [request.workspaceId, request.actor.kind === "person" ? request.actor.id : null, request.actionClass],
    );
    const row = rows[0];
    if (!row || row.tenant !== request.workspaceId) return refuse("workspace_mismatch");
    const actionClass = ACTION_CLASSES.find((c) => c === request.actionClass);
    if (!actionClass) return refuse("unknown_class");
    const level = capLevel(actionClass, (row.level as AutonomyLevel | null) ?? DEFAULT_AUTONOMY[actionClass]);

    if (request.actor.kind !== "person") return byLevel(level);
    if (!row.role) return refuse("not_a_member");
    if (!personMay(row.role, actionClass)) return refuse("role");
    if (actionClass === "external_send") return byLevel(level);
    return { decision: "run", level, notify: false, reason: "person" };
  } catch {
    return refuse("unavailable");
  }
}
