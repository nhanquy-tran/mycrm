import type { PlanUsageView } from "@mycrm/shared";

export type PlanResult = { kind: "ok"; usage: PlanUsageView } | { kind: "forbidden" } | { kind: "error" };
export type PlanApi = { get: () => Promise<PlanResult> };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

function isUsage(v: unknown): v is PlanUsageView {
  if (!isRecord(v) || typeof v.plan !== "string" || !isRecord(v.entitlements) || !isRecord(v.usage)) return false;
  const u = v.usage;
  return isRecord(u.actionClasses) && isRecord(u.aiSpend) && isRecord(u.people);
}

export function createPlanApi(fetchFn: typeof fetch = (...args) => fetch(...args)): PlanApi {
  return {
    get: async () => {
      try {
        const res = await fetchFn("/api/plan", { method: "GET", credentials: "same-origin" });
        if (res.status === 403) return { kind: "forbidden" };
        if (res.status !== 200) return { kind: "error" };
        const body: unknown = await res.json();
        return isUsage(body) ? { kind: "ok", usage: body } : { kind: "error" };
      } catch {
        return { kind: "error" };
      }
    },
  };
}
