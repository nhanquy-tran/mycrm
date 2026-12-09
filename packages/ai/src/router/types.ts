export type Tier = "small" | "mid" | "large";
export type DataClass =
  | "mail_metadata" | "mail_body" | "calendar_event" | "contact"
  | "crm_record" | "note" | "transcript" | "workspace_settings";
export type AutonomyClass =
  | "read" | "internal_write" | "record_create" | "merge"
  | "stage_move" | "external_send" | "delete" | "settings";

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; path: string; reason: string };
export type Validator<T> = (value: unknown) => ValidationResult<T>;

export interface TaskSpec<I, O> {
  name: string;
  tier: Tier;
  essential: boolean;
  autonomy: AutonomyClass;
  egress: { dataClasses: DataClass[]; purpose: string };
  system: string;
  input: Validator<I>;
  render: (input: I) => string;
  output: Validator<O>;
  maxOutputTokens: number;
  untrusted?(input: I): string;
  actions?: string[];
  proposed?(output: O): string[];
  cited?(output: O): string[];
  knownIds?(input: I): string[];
}

export interface Usage { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }

export interface ProviderRequest {
  task: string;
  model: string;
  tier: Tier;
  system: string;
  user: string;
  maxOutputTokens: number;
  delimiter?: string;
  signal: AbortSignal;
}

export interface ModelProvider {
  id: string;
  host: string;
  modelFor(tier: Tier): string;
  complete(req: ProviderRequest): Promise<{ text: string; model: string; usage: Usage; costMicroUsd: number | null }>;
}

export interface BudgetGate {
  check(
    workspaceId: string,
    task: { name: string; tier: Tier; essential: boolean },
  ): Promise<{ allow: true; tier: Tier } | { allow: false }>;
}

export type AiError =
  | "unknown_task" | "input_invalid" | "cap_reached" | "budget_unavailable"
  | "provider_error" | "invalid_output" | "record_failed" | "refused_injection";

export type AiResult<O> =
  | { ok: true; output: O; callId: string; provider: string; model: string; tier: Tier }
  | { ok: false; error: AiError; callId: string | null };

export interface CallStart {
  callId: string;
  workspaceId: string;
  actor: string;
  task: string;
  tierAsked: Tier;
  tierUsed: Tier;
  provider: string;
  host: string;
  model: string;
  dataClasses: DataClass[];
  purpose: string;
  autonomy: AutonomyClass;
  startedAt: Date;
}

export interface CallOutcome {
  result: "ok" | AiError;
  usage: Usage | null;
  costMicroUsd: number | null;
  finishedAt: Date;
}

export interface CallRecorder {
  start(call: CallStart): Promise<void>;
  finish(call: CallStart, outcome: CallOutcome): Promise<void>;
}

export interface Fixture { key: string; text: string; usage: Usage }

export interface AiRouterPorts {
  resolveProvider(workspaceId: string): Promise<ModelProvider>;
  budgetGate: BudgetGate;
  recorders: CallRecorder[];
  timeoutMs?: number;
  randomHex?: (bytes: number) => string;
}

export interface AiRouter {
  run<I, O>(
    task: TaskSpec<I, O> | string,
    input: unknown,
    ctx: { workspaceId: string; actorUserId?: string },
  ): Promise<AiResult<O>>;
}
