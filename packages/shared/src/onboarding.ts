export type BackfillProgress = {
  status: "running" | "done";
  processed: number;
  estimate: number | null;
  percent: number;
  secondsRemaining: number | null;
  stalled: boolean;
  startedAt: string;
};
