import type { AiUsageView } from "./ai-usage.js";

export type PlanName = "free" | "pro" | "team";

export type PlanEntitlementsView = {
  maxDoAndTellClasses: number | null;
  allowDoSilently: boolean;
  weeklyMemoryReview: boolean;
  auditExport: boolean;
};

export type PlanUsageView = {
  plan: PlanName;
  entitlements: PlanEntitlementsView;
  usage: {
    actionClasses: { used: number; limit: number | null; reached: boolean };
    aiSpend: AiUsageView;
    people: { count: number; limit: null };
  };
};
