import { readUsage } from "@mycrm/ai";
import { DEFAULT_AUTONOMY, type ActionClass, type AutonomyLevel, type PlanUsageView } from "@mycrm/shared";
import type { AiUsageDeps } from "../ai-usage";
import { entitlements } from "./entitlements";
import { getWorkspacePlanWith } from "./plan";

const RANK: Record<AutonomyLevel, number> = { off: 0, suggest: 1, do_and_tell: 2, do_silently: 3 };

// The defaults every workspace starts with are part of every plan; only classes the workspace raised count.
const counts = (actionClass: ActionClass, level: AutonomyLevel): boolean =>
  RANK[level] >= RANK.do_and_tell && RANK[level] > RANK[DEFAULT_AUTONOMY[actionClass]];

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
  const used = base.levels.filter((r) => r.action_class in DEFAULT_AUTONOMY && counts(r.action_class, r.level)).length;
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
