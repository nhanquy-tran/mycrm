import type { RiskReason } from "@mycrm/shared";
import type { BriefDealSignal } from "../records";

export type RiskInput = BriefDealSignal & { lastMailAt: string | null; lastMeetingAt: string | null };
export type RiskedDeal = {
  id: string;
  name: string;
  stageName: string | null;
  companyName: string | null;
  amount: string | null;
  reasons: RiskReason[];
  lastActivity: { kind: "note" | "task" | "mail" | "meeting"; at: string } | null;
};

export function evaluateRisk(deals: RiskInput[], now: Date): RiskedDeal[] {
  void [deals, now];
  throw new Error("not implemented");
}
