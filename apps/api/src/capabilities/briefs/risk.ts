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

export const NO_ACTIVITY_DAYS = 14;
export const STAGE_STALE_DAYS = 21;
export const MAX_AT_RISK = 20;

const DAY = 24 * 60 * 60 * 1000;

export function lastActivityOf(d: RiskInput): RiskedDeal["lastActivity"] {
  const candidates = [
    { kind: "note", at: d.lastNoteAt },
    { kind: "task", at: d.lastCompletedTaskAt },
    { kind: "mail", at: d.lastMailAt },
    { kind: "meeting", at: d.lastMeetingAt },
  ] as const;
  let best: RiskedDeal["lastActivity"] = null;
  for (const c of candidates) {
    if (c.at && (!best || Date.parse(c.at) > Date.parse(best.at))) best = { kind: c.kind, at: c.at };
  }
  return best;
}

export function evaluateRisk(deals: RiskInput[], now: Date): RiskedDeal[] {
  const noActivityBefore = now.getTime() - NO_ACTIVITY_DAYS * DAY;
  const staleBefore = now.getTime() - STAGE_STALE_DAYS * DAY;
  const risked: { deal: RiskedDeal; sortAt: number }[] = [];
  for (const d of deals) {
    const lastActivity = lastActivityOf(d);
    const reasons: RiskReason[] = [];
    const sortAt = Date.parse(lastActivity?.at ?? d.createdAt);
    if (sortAt < noActivityBefore) reasons.push("no_activity");
    if (Date.parse(d.updatedAt) < staleBefore) reasons.push("stage_stale");
    if (d.overdueTaskCount > 0) reasons.push("overdue_tasks");
    if (reasons.length === 0) continue;
    risked.push({
      deal: { id: d.id, name: d.name, stageName: d.stageName, companyName: d.companyName, amount: d.amount, reasons, lastActivity },
      sortAt,
    });
  }
  risked.sort(
    (a, b) =>
      b.deal.reasons.length - a.deal.reasons.length ||
      a.sortAt - b.sortAt ||
      (a.deal.id < b.deal.id ? -1 : a.deal.id > b.deal.id ? 1 : 0),
  );
  return risked.slice(0, MAX_AT_RISK).map((r) => r.deal);
}
