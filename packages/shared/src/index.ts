export * from "./ai-usage.js";
export * from "./plan-usage.js";
export * from "./ai-egress.js";
export * from "./connections.js";
export * from "./onboarding.js";
export * from "./ai-settings.js";
export * from "./records.js";

export const PRODUCT_NAME = "mycrm";

export type HealthStatus = { status: "ok" | "degraded"; checks: Record<string, "ok" | "fail"> };

export function overallStatus(checks: HealthStatus["checks"]): HealthStatus["status"] {
  return Object.values(checks).every((c) => c === "ok") ? "ok" : "degraded";
}

export type WorkspaceRole = "admin" | "member" | "viewer";

export type InvitationView = {
  id: string;
  email: string;
  role: WorkspaceRole;
  createdAt: string;
  expiresAt: string;
};

export type MeResponse = {
  user: { id: string; email: string; displayName: string | null };
  workspace: { id: string; name: string };
  role: WorkspaceRole;
};

export type AgentScope = "read" | "draft" | "write" | "send";
export type AgentTokenView = {
  id: string;
  name: string;
  scopes: AgentScope[];
  prefix: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
};

export type ActorKind = "person" | "agent" | "system";

export type Actor = { kind: ActorKind; id: string | null };

export type AuditEventView = {
  id: string;
  occurredAt: string;
  actorKind: ActorKind;
  actorId: string | null;
  actorName: string | null;
  operation: "insert" | "update" | "delete";
  table: string;
  rowId: string;
  changedColumns: string[];
};

export type FieldEvidenceView = {
  value: string | null;
  quote: string | null;
  quoteRemoved?: boolean;
  model: string;
  task: string;
  sourceType: "message" | "event" | "transcript" | "note";
  confidence: number;
  startSeconds?: number | null;
  createdAt: string;
};

export type HistoryEntry =
  | {
      id: string;
      kind: "ai";
      value: string | null;
      sourceType: FieldEvidenceView["sourceType"];
      sourceId: string;
      quote: string | null;
      model: string;
      task: string;
      confidence: number;
      startSeconds?: number | null;
      createdAt: string;
    }
  | { id: string; kind: "person"; value: string | null; editedBy: string | null; createdAt: string };

export type HistoryPage = { items: HistoryEntry[]; next: string | null };

export type FactEntry = {
  id: string;
  predicate: string;
  object: string;
  validFrom: string;
  validTo: string | null;
  retiredAt: string | null;
  source: "person" | "ai";
  confidence?: number | null;
  model?: string | null;
  sourceType?: string | null;
  quote?: string | null;
  sourceRemoved?: boolean;
};

export type FactsPage = { items: FactEntry[]; next: string | null };

export type ExclusionKind = "domain" | "address" | "label";
export type ExclusionRuleView = { id: string; kind: ExclusionKind; value: string; createdAt: string };

export type ActionClass =
  | "read"
  | "internal_write"
  | "record_create"
  | "merge"
  | "stage_move"
  | "external_send"
  | "delete"
  | "settings";
export type AutonomyLevel = "suggest" | "do_and_tell" | "do_silently" | "off";
export type Admission = {
  decision: "run" | "propose" | "refuse";
  level: AutonomyLevel | null;
  notify: boolean;
  reason: string;
};
export type AutonomySettingView = { actionClass: ActionClass; level: AutonomyLevel; source: "default" | "set" };

export const ACTION_CLASSES: readonly ActionClass[] = [
  "read",
  "internal_write",
  "record_create",
  "merge",
  "stage_move",
  "external_send",
  "delete",
  "settings",
];
export const AUTONOMY_LEVELS: readonly AutonomyLevel[] = ["suggest", "do_and_tell", "do_silently", "off"];
export const DEFAULT_AUTONOMY: Record<ActionClass, AutonomyLevel> = {
  read: "do_silently",
  internal_write: "do_and_tell",
  record_create: "do_and_tell",
  merge: "suggest",
  stage_move: "suggest",
  external_send: "suggest",
  delete: "off",
  settings: "off",
};
// Free plan: no billing exists yet, so external sends never go above suggest.
export const PLAN_MAX_EXTERNAL_SEND: AutonomyLevel = "suggest";

export type RiskReason = "no_activity" | "stage_stale" | "overdue_tasks";
export type BriefTaskView = {
  id: string;
  title: string;
  dueAt: string;
  dealId: string | null;
  contactId: string | null;
  companyId: string | null;
};
export type AtRiskDealView = {
  id: string;
  name: string;
  stageName: string | null;
  companyName: string | null;
  amount: string | null;
  reasons: RiskReason[];
  lastActivity: { kind: "note" | "task" | "mail" | "meeting"; at: string } | null;
  reason: string;
  reasonSource: "ai" | "rules";
};
export type ProposalStatus = "pending" | "approved" | "rejected" | "done" | "undone";
export type ProposalSourceType = "message" | "event" | "transcript" | "note" | "instruction";
export type ProposalView = {
  id: string;
  actionClass: ActionClass;
  summary: string;
  sourceType: ProposalSourceType;
  sourceId: string;
  evidenceQuote: string | null;
  status: ProposalStatus;
  createdAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  rejectReason: string | null;
  undoable: boolean;
  undoneBy: string | null;
  undoneAt: string | null;
};
export type BriefView = { generatedAt: string; truncated: boolean; tasks: BriefTaskView[]; atRisk: AtRiskDealView[] };
export type FollowUpDraftView = { subject: string; to: string; body: string };
export type AskCitationView = { kind: "contact" | "company" | "deal" | "note" | "fact" | "mail"; id: string; title: string };
export type AskAnswerView = { status: "answered" | "refused"; answer: string | null; citations: AskCitationView[] };
declare const verifiedRecipients: unique symbol;
export type VerifiedRecipients = string[] & { readonly [verifiedRecipients]: true };
export type RecipientGuardInput = { to: string[]; cc: string[]; bcc: string[]; actor: Actor };
export type RecipientGuardError = "invalid_request" | "recipient_not_contact" | "unavailable";
export type RecipientGuardResult = { ok: true; recipients: VerifiedRecipients } | { ok: false; error: RecipientGuardError };
export type ExplainTotalDealView = { id: string; name: string; amount: string | null };
export type ExplainTotalView = {
  status: "explained" | "refused" | "empty";
  total: string;
  count: number;
  truncated: boolean;
  deals: ExplainTotalDealView[];
  explanation: string | null;
  citations: { id: string; name: string }[];
};
