export type AiEgressOutcome = "started" | "ok" | "provider_error" | "invalid_output" | "record_failed";

export type AiEgressRowView = {
  id: string;
  callId: string;
  task: string;
  purpose: string;
  autonomyClass: string;
  dataClasses: string[];
  provider: string;
  endpointHost: string;
  model: string;
  tierRequested: "small" | "mid" | "large";
  tierUsed: "small" | "mid" | "large";
  actorKind: "person" | "system";
  actorUserId: string | null;
  startedAt: string;
  finishedAt: string | null;
  outcome: AiEgressOutcome;
  errorCode: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  costMicroUsd: number | null;
  refusalReason: "injection" | null;
};
