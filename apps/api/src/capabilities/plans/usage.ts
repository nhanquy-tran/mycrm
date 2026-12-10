import { readUsage } from "@mycrm/ai";
import { ACTION_CLASSES, DEFAULT_AUTONOMY, type ActionClass, type AutonomyLevel, type PlanUsageView } from "@mycrm/shared";
import type { AiUsageDeps } from "../ai-usage";
import { entitlements } from "./entitlements";
import { getWorkspacePlanWith } from "./plan";

const COUNTED: readonly AutonomyLevel[] = ["do_and_tell", "do_silently"];

export async function readPlanUsage(deps: AiUsageDeps, workspaceId: string): Promise<PlanUsageView> {
  const [base, aiSpend] = await Promise.all([
    deps.inWorkspace(workspaceId, async (client) => {
      const plan = await getWorkspacePlanWith(client);
      const levels = await client.query<{ action_class: ActionClass; level: AutonomyLevel }>(
        "select action_class, level from autonomy_settings where workspace_id = $1",
        [workspaceId],
      );
      const members = await client.query<{ count: number }>(
        "select count(*)::int as count from workspace_members where workspace_id = $1",
        [workspaceId],
      );
      return { plan, levels: levels.rows, people: Number(members.rows[0]?.count ?? 0) };
    }),
    readUsage(deps, workspaceId),
  ]);
  const stored = new Map(base.levels.map((r) => [r.action_class, r.level]));
  const used = ACTION_CLASSES.filter((c) => COUNTED.includes(stored.get(c) ?? DEFAULT_AUTONOMY[c])).length;
  const ent = entitlements(base.plan);
  const limit = ent.maxDoAndTellClasses;
  return {
    plan: base.plan,
    entitlements: ent,
    usage: {
      actionClasses: { used, limit, reached: limit !== null && used >= limit },
      aiSpend,
      people: { count: base.people, limit: null },
    },
  };
}
