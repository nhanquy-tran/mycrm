import type { PlanUsageView } from "@mycrm/shared";
import type { AiUsageDeps } from "../ai-usage";

export function readPlanUsage(_deps: AiUsageDeps, _workspaceId: string): Promise<PlanUsageView> {
  return Promise.reject(new Error("not implemented"));
}
