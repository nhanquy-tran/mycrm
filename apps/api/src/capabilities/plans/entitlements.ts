export type Plan = "free" | "pro" | "team";

export type Entitlements = {
  maxDoAndTellClasses: number | null;
  allowDoSilently: boolean;
  weeklyMemoryReview: boolean;
  auditExport: boolean;
};

export function entitlements(_plan: Plan): Entitlements {
  throw new Error("not implemented");
}

export function parsePlan(_value: unknown): Plan {
  throw new Error("not implemented");
}
