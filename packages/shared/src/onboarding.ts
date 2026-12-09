export type BackfillProgress = {
  status: "running" | "done";
  processed: number;
  estimate: number | null;
  percent: number;
  secondsRemaining: number | null;
  stalled: boolean;
  startedAt: string;
};

export type FirstValueDealView = {
  id: string;
  name: string;
  stageName: string | null;
  companyName: string | null;
  amount: string | null;
  updatedAt: string;
};

export type FirstValueContactView = {
  id: string;
  fullName: string;
  email: string | null;
  companyName: string | null;
  dealCount: number;
};

export type FirstValueView = {
  ready: boolean;
  elapsedSeconds: number | null;
  withinTarget: boolean;
  backfillStatus: "running" | "done" | null;
  deals: FirstValueDealView[];
  contacts: FirstValueContactView[];
};
