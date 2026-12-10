import { AsyncLocalStorage } from "node:async_hooks";
import { serve } from "@hono/node-server";
import { createPlatformRouter, parseDefaultCap, type InWorkspace } from "@mycrm/ai";
import { createPool, ping } from "@mycrm/db";
import { loadEncryptionKey } from "@mycrm/shared/secrets";
import { createRemoteJWKSet } from "jose";
import { createApp } from "./app";
import type pg from "pg";
import { recordRefusedSend } from "./capabilities/audit";
import { followUpRoutes } from "./capabilities/briefs";
import { clearOwnerMissing } from "./capabilities/import";
import { listSentStyle, mailboxDataImpact, purgeMailboxData } from "./capabilities/capture";
import { settingsHandler } from "./capabilities/customisation";
import { createRateLimiter, DEFAULT_RATE_LIMIT_PER_MINUTE } from "./capabilities/agent-surface";
import { connectionHasScope } from "./capabilities/connections";
import { removeQuotesForSources } from "./capabilities/evidence";
import {
  registerHandler,
  removeProposalSourceText,
  sendMailHandler,
  proposeSendMail,
  type SendMailDeps,
  type SendMailInput,
} from "./capabilities/decisions";
import { createDealFromProposal, existingContactEmails, moveStageFromProposal } from "./capabilities/records";
import { registerFactHandler } from "./capabilities/memory";
import { startBackfill } from "./capabilities/onboarding";
import { loadGoogleConfig, loadSessionConfig, readMode, withWorkspace } from "./capabilities/workspaces";

const mode = readMode(process.env);
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const session = loadSessionConfig(process.env);
const encryptionKey = loadEncryptionKey(process.env);
const pool = createPool(url);
// Refusal audit rows use their own small pool so a caller holding a main-pool connection can never wait on it.
const refusalPool = createPool(url, { max: 2, connectionTimeoutMillis: 2000 });
const port = Number(process.env.PORT ?? 8080);
const googleConfig = loadGoogleConfig(process.env);
if (!googleConfig) console.warn("Google sign-in is off: set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and PUBLIC_URL");
const google = {
  config: googleConfig,
  fetch: globalThis.fetch,
  keys: createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs")),
};
const aiUsage = {
  inWorkspace: ((id, fn, actor) => withWorkspace(pool, id, fn, actor)) as InWorkspace,
  defaultCapMicroUsd: parseDefaultCap(process.env.AI_DEFAULT_MONTHLY_CAP_USD),
};
const aiEgress = { inWorkspace: aiUsage.inWorkspace };
const connections = {
  pool,
  session,
  encryptionKey,
  google: { config: googleConfig, fetch: globalThis.fetch },
  hubspot: { fetch: globalThis.fetch, clearSyncPause: clearOwnerMissing },
  purgeMailboxData: (client: pg.PoolClient, workspaceId: string, accountEmail: string) =>
    purgeMailboxData(client, workspaceId, accountEmail, { evidence: removeQuotesForSources, decisions: removeProposalSourceText }),
  mailboxDataImpact,
  afterConnect: async (who: { workspaceId: string; userId: string }) => void (await startBackfill(pool, who)),
};
const agentTokens = { pool, session };
const rateLimit = Number(process.env.API_RATE_LIMIT_PER_MINUTE);
const apiV1 = {
  pool,
  session,
  limiter: createRateLimiter({ limit: Number.isInteger(rateLimit) && rateLimit > 0 ? rateLimit : DEFAULT_RATE_LIMIT_PER_MINUTE }),
};
const aiSettings ={ inWorkspace: aiUsage.inWorkspace, encryptionKey, env: process.env };
const ai = createPlatformRouter({ inWorkspace: aiUsage.inWorkspace, env: process.env, fetch: globalThis.fetch, encryptionKey });
const onboarding = { pool, ai };
const briefs = { pool, ai };
const ask = { pool, ai };
const mcp = { pool, session, ai };
const memory = { pool, ai };
const customisation = { ai };
registerHandler("settings", settingsHandler);
registerHandler("record_create", createDealFromProposal);
registerHandler("stage_move", moveStageFromProposal);
const sendMailDeps: SendMailDeps = {
  hasScope: connectionHasScope,
  contactEmails: existingContactEmails,
  recordRefusedSend: (ws, actor, reason) => recordRefusedSend(refusalPool, ws, actor, reason),
};
registerHandler("external_send", sendMailHandler(sendMailDeps));
registerFactHandler();
// sentStyle(userId) has no workspace argument, so the session's workspace travels in async context
const requestWorkspace = new AsyncLocalStorage<string>();
const followUp = {
  pool,
  ai,
  proposeSendMail: (client: pg.PoolClient, input: unknown) =>
    proposeSendMail(client, input as SendMailInput, sendMailDeps),
  sentStyle: (userId: string) => {
    const workspaceId = requestWorkspace.getStore();
    if (!workspaceId) return Promise.reject(new Error("no workspace in request"));
    return listSentStyle(pool, workspaceId, userId);
  },
};
serve({
  fetch: createApp({
    dbReady: () => ping(pool),
    workspaces: { pool, session, mode },
    google,
    aiUsage,
    plans: aiUsage,
    aiEgress,
    connections,
    agentTokens,
    apiV1,
    mcp,
    aiSettings,
    onboarding,
    briefs,
    ask,
    memory,
    meetings: { ai },
    customisation,
    routes: (app) => {
      app.use("/briefs/deals/*", (c, next) => requestWorkspace.run(c.get("session").workspaceId, next));
      app.route("/", followUpRoutes(followUp));
    },
  }).fetch,
  port,
});
console.warn(`api listening on ${port}`);
