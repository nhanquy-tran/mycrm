export type Plan = "free" | "pro" | "team";

export type Entitlements = {
  maxDoAndTellClasses: number | null;
  allowDoSilently: boolean;
  weeklyMemoryReview: boolean;
  auditExport: boolean;
};

const LIMITS: Record<Plan, Entitlements> = {
  free: { maxDoAndTellClasses: 1, allowDoSilently: false, weeklyMemoryReview: false, auditExport: false },
  pro: { maxDoAndTellClasses: null, allowDoSilently: true, weeklyMemoryReview: true, auditExport: false },
  team: { maxDoAndTellClasses: null, allowDoSilently: true, weeklyMemoryReview: true, auditExport: true },
};

export function entitlements(plan: Plan): Entitlements {
  return { ...LIMITS[parsePlan(plan)] };
}

export function parsePlan(value: unknown): Plan {
  return value === "pro" || value === "team" ? value : "free";
}
