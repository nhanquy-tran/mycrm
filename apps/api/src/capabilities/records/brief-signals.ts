import type pg from "pg";
import type { BriefTaskView } from "@mycrm/shared";

export type BriefDealSignal = {
  id: string;
  name: string;
  stageName: string | null;
  companyName: string | null;
  amount: string | null;
  contactEmail: string | null;
  createdAt: string;
  updatedAt: string;
  lastNoteAt: string | null;
  lastCompletedTaskAt: string | null;
  overdueTaskCount: number;
};
export type BriefSignals = { deals: BriefDealSignal[]; truncated: boolean; tasks: BriefTaskView[] };

export async function listBriefSignals(client: Pick<pg.PoolClient, "query">): Promise<BriefSignals> {
  void client;
  throw new Error("not implemented");
}
