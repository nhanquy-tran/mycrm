/* eslint-disable @typescript-eslint/no-unused-vars -- stub until implemented */
import type { BackfillProgress } from "@mycrm/shared";

export type BackfillRow = {
  status: "running" | "done";
  processed: number;
  totalEstimate: number | null;
  startedAt: Date;
  updatedAt: Date;
};

export function backfillProgress(_row: BackfillRow, _now: Date): BackfillProgress {
  throw new Error("not implemented");
}
