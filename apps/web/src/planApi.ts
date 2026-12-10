import type { PlanUsageView } from "@mycrm/shared";

export type PlanResult = { kind: "ok"; usage: PlanUsageView } | { kind: "forbidden" } | { kind: "error" };
export type PlanApi = { get: () => Promise<PlanResult> };

export function createPlanApi(_fetchFn: typeof fetch = (...args) => fetch(...args)): PlanApi {
  return { get: () => Promise.reject(new Error("not implemented")) };
}
