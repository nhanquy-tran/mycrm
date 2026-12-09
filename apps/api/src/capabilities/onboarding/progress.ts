import type { BackfillProgress } from "@mycrm/shared";

export type BackfillRow = {
  status: "running" | "done";
  processed: number;
  totalEstimate: number | null;
  startedAt: Date;
  updatedAt: Date;
};

const STALLED_MS = 10 * 60 * 1000;

export function backfillProgress(row: BackfillRow, now: Date): BackfillProgress {
  const done = row.status === "done";
  const estimate = row.totalEstimate === null ? null : Math.max(row.totalEstimate, row.processed);
  let percent = 100;
  if (!done) percent = estimate ? Math.min(99, Math.floor((100 * row.processed) / estimate)) : 0;
  let secondsRemaining: number | null = null;
  if (!done && estimate !== null && row.processed > 0) {
    const elapsed = (now.getTime() - row.startedAt.getTime()) / 1000;
    secondsRemaining = Math.max(0, Math.round(((estimate - row.processed) * elapsed) / row.processed));
  }
  return {
    status: row.status,
    processed: row.processed,
    estimate,
    percent,
    secondsRemaining,
    stalled: !done && row.updatedAt.getTime() < now.getTime() - STALLED_MS,
    startedAt: row.startedAt.toISOString(),
  };
}
