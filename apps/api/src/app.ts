import { Hono } from "hono";
import type pg from "pg";
import { overallStatus, type HealthStatus } from "@mycrm/shared";
import {
  assertRoleDeclarations,
  sessionAndRole,
  googleRoutes,
  invitationRoutes,
  workspaceRoutes,
  type GoogleDeps,
  type Mode,
  type SessionConfig,
  type SessionContext,
} from "./capabilities/workspaces";

import { auditRoutes, type AuditStore } from "./capabilities/audit";
import { aiUsageRoutes, type AiUsageDeps } from "./capabilities/ai-usage";
import { planRoutes } from "./capabilities/plans";
import { aiEgressRoutes, type AiEgressDeps } from "./capabilities/ai-egress";
import { connectionRoutes, type ConnectionDeps } from "./capabilities/connections";
import { agentTokenRoutes, apiV1Routes, mcpRoutes, type AgentTokenDeps, type ApiV1Deps, type McpDeps } from "./capabilities/agent-surface";
import { aiSettingsRoutes, type AiSettingsDeps } from "./capabilities/ai-settings";

import { backfillRoutes, firstValueRoutes, onboardingRoutes, type OnboardingDeps } from "./capabilities/onboarding";
import { exclusionRoutes, pgExclusionStore, type ExclusionStore } from "./capabilities/capture";
import { recordsRoutes } from "./capabilities/records";
import { mergeSuggestionRoutes } from "./capabilities/entity-resolution";
import { evidenceRoutes, removeQuotesForSources } from "./capabilities/evidence";
import { decisionsRoutes, removeProposalSourceText } from "./capabilities/decisions";
import { importRoutes } from "./capabilities/import";
import { factCorrectionRoutes, factsRoutes, playbookRoutes, playbookReviewRoutes, type PlaybookDeps } from "./capabilities/memory";
import { customisationRoutes, type CustomisationDeps } from "./capabilities/customisation";
import { briefRoutes, type BriefDeps } from "./capabilities/briefs";
import { askRoutes, type AskDeps } from "./capabilities/ask";
import { listEventSummaries, meetingRoutes, type MeetingDeps } from "./capabilities/meetings";

export type AppEnv = { Variables: { session: SessionContext } };

export type Deps = {
  dbReady: () => Promise<boolean>;
  workspaces?: { pool: pg.Pool; session: SessionConfig; mode?: Mode };
  google?: GoogleDeps;
  audit?: { store?: AuditStore };
  aiUsage?: AiUsageDeps;
  plans?: AiUsageDeps;
  aiEgress?: AiEgressDeps;
  connections?: ConnectionDeps;
  agentTokens?: AgentTokenDeps;
  apiV1?: ApiV1Deps;
  mcp?: McpDeps;
  aiSettings?: AiSettingsDeps;
  onboarding?: OnboardingDeps;
  briefs?: BriefDeps;
  ask?: AskDeps;
  memory?: PlaybookDeps;
  customisation?: CustomisationDeps;
  captureExclusions?: ExclusionStore;
  meetings?: MeetingDeps;
  routes?: (app: Hono<AppEnv>) => void;
};

export function createApp(deps: Deps): Hono<AppEnv> {
  if (deps.routes && !deps.workspaces) {
    throw new Error("createApp: routes need workspaces (session and role middleware)");
  }
  const app = new Hono<AppEnv>();
  if (deps.workspaces) app.use("*", sessionAndRole(deps.workspaces.pool, deps.workspaces.session));
  app.get("/healthz", (c) => c.json({ status: "ok" }));
  app.get("/readyz", async (c) => {
    const checks: HealthStatus["checks"] = { db: (await deps.dbReady()) ? "ok" : "fail" };
    const body: HealthStatus = { status: overallStatus(checks), checks };
    return c.json(body, body.status === "ok" ? 200 : 503);
  });
  if (deps.workspaces) {
    app.route("/", workspaceRoutes(deps.workspaces.pool, deps.workspaces.session));
    app.route(
      "/",
      invitationRoutes(
        deps.workspaces.pool,
        deps.workspaces.session,
        deps.google?.config?.publicUrl ?? process.env.PUBLIC_URL ?? "",
      ),
    );
    app.route("/", auditRoutes(deps.workspaces.pool, deps.workspaces.session, deps.audit?.store));
    if (deps.google) app.route("/", googleRoutes(deps.workspaces.pool, deps.workspaces.session, deps.google, deps.workspaces.mode ?? "multi"));
    if (deps.aiUsage) app.route("/", aiUsageRoutes(deps.aiUsage));
    if (deps.plans) app.route("/", planRoutes(deps.plans));
    if (deps.aiEgress) app.route("/", aiEgressRoutes(deps.aiEgress));
    if (deps.connections) app.route("/", connectionRoutes(deps.connections));
    if (deps.agentTokens) app.route("/", agentTokenRoutes(deps.agentTokens));
    if (deps.apiV1) app.route("/", apiV1Routes(deps.apiV1));
    if (deps.mcp) app.route("/", mcpRoutes(deps.mcp));
    if (deps.aiSettings) app.route("/", aiSettingsRoutes(deps.aiSettings));
    if (deps.onboarding) {
      app.route("/", onboardingRoutes(deps.onboarding));
      app.route("/", backfillRoutes(deps.onboarding));
      app.route("/", firstValueRoutes(deps.onboarding));
    }
    if (deps.briefs) app.route("/", briefRoutes(deps.briefs));
    if (deps.ask) app.route("/", askRoutes(deps.ask));
    if (deps.memory) {
      app.route("/", playbookRoutes(deps.memory));
      app.route("/", playbookReviewRoutes(deps.memory));
    }
    app.route("/", exclusionRoutes(deps.workspaces.pool, deps.captureExclusions ?? pgExclusionStore(deps.workspaces.pool, { evidence: removeQuotesForSources, decisions: removeProposalSourceText })));
    const recordsPool = deps.workspaces.pool;
    app.route("/", recordsRoutes(recordsPool, (ws, ids) => listEventSummaries(recordsPool, ws, ids)));
    app.route("/", mergeSuggestionRoutes(deps.workspaces.pool));
    app.route("/", importRoutes(deps.workspaces.pool));
    app.route("/", evidenceRoutes(deps.workspaces.pool));
    app.route("/", decisionsRoutes(deps.workspaces.pool));
    app.route("/", factsRoutes(deps.workspaces.pool));
    app.route("/", customisationRoutes(deps.workspaces.pool, deps.customisation));
    app.route("/", factCorrectionRoutes(deps.workspaces.pool));
    app.route("/", meetingRoutes(deps.workspaces.pool, deps.meetings));
  }
  deps.routes?.(app);
  assertRoleDeclarations(app);
  return app;
}
