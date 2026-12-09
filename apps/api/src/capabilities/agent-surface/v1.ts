import { Hono } from "hono";
import type { Context, MiddlewareHandler } from "hono";
import type pg from "pg";
import type { Admission } from "@mycrm/shared";
import { admit, listProposals, parseProposalQuery } from "../decisions";
import { createContact, getContact, listContacts, recordFailure } from "../records";
import { withWorkspace, type SessionConfig } from "../workspaces";
import { authenticateAgentToken } from "./authenticate";
import type { AgentAuthResult } from "./types";

export type RateLimitDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number };
export type RateLimiter = { check: (key: string) => RateLimitDecision };
export type ApiV1Deps = { pool: pg.Pool; session: SessionConfig; limiter?: RateLimiter };
export type RateLimiterOptions = { limit: number; windowMs?: number; now?: () => number };

export const DEFAULT_RATE_LIMIT_PER_MINUTE = 120;

// Fixed window per key, in memory and per process.
export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  const windowMs = options.windowMs ?? 60_000;
  const now = options.now ?? Date.now;
  const windows = new Map<string, { start: number; count: number }>();
  return {
    check(key) {
      const at = now();
      for (const [k, w] of windows) if (at - w.start >= windowMs) windows.delete(k);
      const current = windows.get(key);
      if (!current) {
        windows.set(key, { start: at, count: 1 });
        return { allowed: true };
      }
      if (current.count >= options.limit) {
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((current.start + windowMs - at) / 1000)) };
      }
      current.count += 1;
      return { allowed: true };
    },
  };
}

const OPENAPI_PATH = "/api/v1/openapi.json";

const errorResponse = (description: string) => ({
  description,
  content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
});
const security = [{ bearerAuth: [] }];
const COMMON_ERRORS = {
  "401": errorResponse("Missing, invalid, revoked or expired token"),
  "403": errorResponse("Scope, role or autonomy level does not allow it (insufficient_scope, forbidden, action_off)"),
  "429": errorResponse("Rate limit exceeded; see Retry-After"),
  "503": errorResponse("Unavailable; nothing was written"),
};
const listParams = [
  { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 50 } },
  { name: "cursor", in: "query", schema: { type: "string" } },
];

export const openApiDocument: Record<string, unknown> = {
  openapi: "3.1.0",
  info: { title: "mycrm REST API", version: "1.0.0", description: "Integration API authenticated with an agent token." },
  servers: [{ url: "/api/v1" }],
  security,
  paths: {
    "/api/v1/contacts": {
      get: {
        operationId: "listContacts",
        summary: "List contacts, newest first (scope read)",
        security,
        parameters: [...listParams, { name: "companyId", in: "query", schema: { type: "string", format: "uuid" } }],
        responses: {
          "200": {
            description: "A page of contacts",
            content: { "application/json": { schema: { $ref: "#/components/schemas/ContactPage" } } },
          },
          "400": errorResponse("invalid_request"),
          ...COMMON_ERRORS,
        },
      },
      post: {
        operationId: "createContact",
        summary: "Create a contact (scope write)",
        security,
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/NewContact" } } },
        },
        responses: {
          "201": { description: "The contact", content: { "application/json": { schema: { $ref: "#/components/schemas/Contact" } } } },
          "400": errorResponse("invalid_request or company_not_found"),
          "409": errorResponse("approval_required: the workspace asks for approval of record creation; nothing was written"),
          ...COMMON_ERRORS,
        },
      },
    },
    "/api/v1/contacts/{id}": {
      get: {
        operationId: "getContact",
        summary: "Get a contact (scope read)",
        security,
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: {
          "200": { description: "The contact", content: { "application/json": { schema: { $ref: "#/components/schemas/Contact" } } } },
          "404": errorResponse("not_found"),
          ...COMMON_ERRORS,
        },
      },
    },
    "/api/v1/proposals": {
      get: {
        operationId: "listProposals",
        summary: "List proposals without their payload (scope read; owner must be a member or admin)",
        security,
        parameters: [
          ...listParams,
          { name: "status", in: "query", schema: { type: "string", enum: ["pending", "approved", "rejected", "done", "undone"] } },
        ],
        responses: {
          "200": {
            description: "A page of proposals",
            content: { "application/json": { schema: { $ref: "#/components/schemas/ProposalPage" } } },
          },
          "400": errorResponse("invalid_request"),
          ...COMMON_ERRORS,
        },
      },
    },
    [OPENAPI_PATH]: {
      get: {
        operationId: "getOpenApiDocument",
        summary: "This document (public)",
        security: [],
        responses: { "200": { description: "The OpenAPI document" } },
      },
    },
  },
  components: {
    securitySchemes: { bearerAuth: { type: "http", scheme: "bearer", description: "An agent token (mcrm_at_...)" } },
    schemas: {
      Error: { type: "object", required: ["error"], properties: { error: { type: "string" } } },
      Contact: {
        type: "object",
        required: ["id", "firstName", "createdAt", "updatedAt"],
        properties: {
          id: { type: "string", format: "uuid" },
          companyId: { type: ["string", "null"], format: "uuid" },
          firstName: { type: "string" },
          lastName: { type: ["string", "null"] },
          email: { type: ["string", "null"] },
          phone: { type: ["string", "null"] },
          title: { type: ["string", "null"] },
          createdAt: { type: "string", format: "date-time" },
          updatedAt: { type: "string", format: "date-time" },
        },
      },
      NewContact: {
        type: "object",
        required: ["firstName"],
        properties: {
          firstName: { type: "string" },
          lastName: { type: ["string", "null"] },
          email: { type: ["string", "null"] },
          phone: { type: ["string", "null"] },
          title: { type: ["string", "null"] },
          companyId: { type: ["string", "null"], format: "uuid" },
        },
      },
      ContactPage: {
        type: "object",
        required: ["contacts", "next"],
        properties: {
          contacts: { type: "array", items: { $ref: "#/components/schemas/Contact" } },
          next: { type: ["string", "null"] },
        },
      },
      Proposal: {
        type: "object",
        properties: {
          id: { type: "string", format: "uuid" },
          actionClass: { type: "string" },
          summary: { type: "string" },
          sourceType: { type: "string" },
          sourceId: { type: "string" },
          evidenceQuote: { type: "string" },
          status: { type: "string" },
          createdAt: { type: "string", format: "date-time" },
          decidedBy: { type: ["string", "null"] },
          decidedAt: { type: ["string", "null"], format: "date-time" },
          rejectReason: { type: ["string", "null"] },
          undoable: { type: "boolean" },
          undoneBy: { type: ["string", "null"] },
          undoneAt: { type: ["string", "null"], format: "date-time" },
        },
      },
      ProposalPage: {
        type: "object",
        required: ["proposals", "nextCursor"],
        properties: {
          proposals: { type: "array", items: { $ref: "#/components/schemas/Proposal" } },
          nextCursor: { type: ["string", "null"] },
        },
      },
    },
  },
};

type Authed = Extract<AgentAuthResult, { kind: "ok" }>;
type V1Env = { Variables: { auth: Authed } };
type Failure = { status: 400 | 401 | 403 | 404 | 409 | 503; error: string };
type Success = { status: 200 | 201; body: unknown };

function refusal(admission: Admission): Failure {
  if (admission.decision === "propose") return { status: 409, error: "approval_required" };
  switch (admission.reason) {
    case "token_invalid":
      return { status: 401, error: "unauthorized" };
    case "scope":
      return { status: 403, error: "insufficient_scope" };
    case "level_off":
      return { status: 403, error: "action_off" };
    case "unavailable":
      return { status: 503, error: "unavailable" };
    default:
      return { status: 403, error: "forbidden" };
  }
}

const isFailure = (r: Failure | Success): r is Failure => "error" in r;

export function apiV1Routes(deps: ApiV1Deps): Hono<V1Env> {
  const app = new Hono<V1Env>();
  const limiter = deps.limiter ?? createRateLimiter({ limit: DEFAULT_RATE_LIMIT_PER_MINUTE });

  const reply = (c: Context<V1Env>, r: Failure | Success): Response => {
    if (!isFailure(r)) return c.json(r.body, r.status);
    if (r.status === 401) c.header("WWW-Authenticate", "Bearer");
    return c.json({ error: r.error }, r.status);
  };

  const authenticate: MiddlewareHandler<V1Env> = async (c, next) => {
    if (c.req.path === OPENAPI_PATH) return next();
    const match = /^Bearer (\S+)$/i.exec(c.req.header("authorization") ?? "");
    if (!match?.[1]) return reply(c, { status: 401, error: "unauthorized" });
    const auth = await authenticateAgentToken(deps.pool, match[1], deps.session);
    if (auth.kind === "invalid") return reply(c, { status: 401, error: "unauthorized" });
    if (auth.kind === "unavailable") return reply(c, { status: 503, error: "unavailable" });
    let decision: RateLimitDecision;
    try {
      decision = limiter.check(auth.actor.tokenId);
    } catch {
      return reply(c, { status: 503, error: "unavailable" });
    }
    if (!decision.allowed) {
      c.header("Retry-After", String(decision.retryAfterSeconds));
      return c.json({ error: "rate_limited" }, 429);
    }
    c.set("auth", auth);
    return next();
  };
  app.use("/api/v1", authenticate);
  app.use("/api/v1/*", authenticate);

  // Admission first, then the query, in one workspace transaction taken from the token row.
  const guarded = async (
    c: Context<V1Env>,
    actionClass: "read" | "record_create",
    fn: (tx: pg.PoolClient, auth: Authed) => Promise<Failure | Success>,
  ): Promise<Response> => {
    const auth = c.get("auth");
    try {
      const result = await withWorkspace(
        deps.pool,
        auth.workspaceId,
        async (tx) => {
          const admission = await admit(tx, { workspaceId: auth.workspaceId, actor: auth.actor, actionClass });
          if (admission.decision !== "run") return refusal(admission);
          return fn(tx, auth);
        },
        { kind: "agent", id: auth.actor.tokenId },
      );
      return reply(c, result);
    } catch (e) {
      const known = recordFailure(e);
      if (!known) return reply(c, { status: 503, error: "unavailable" });
      return reply(c, { status: known.status, error: known.error === "invalid_cursor" ? "invalid_request" : known.error });
    }
  };

  app.get(OPENAPI_PATH, (c) => {
    c.header("Cache-Control", "public, max-age=300");
    return c.json(openApiDocument);
  });

  app.get("/api/v1/contacts", (c) =>
    guarded(c, "read", async (tx) => {
      const { items, next } = await listContacts(tx, (k) => c.req.query(k));
      return { status: 200, body: { contacts: items, next } };
    }),
  );

  app.get("/api/v1/contacts/:id", (c) =>
    guarded(c, "read", async (tx) => ({ status: 200, body: await getContact(tx, c.req.param("id")) })),
  );

  app.post("/api/v1/contacts", async (c) => {
    const body = await c.req.json().catch(() => null);
    return guarded(c, "record_create", async (tx) => ({ status: 201, body: await createContact(tx, body, { kind: "agent" }) }));
  });

  app.get("/api/v1/proposals", (c) =>
    guarded(c, "read", async (tx, auth) => {
      const parsed = parseProposalQuery(
        { status: c.req.query("status"), limit: c.req.query("limit"), cursor: c.req.query("cursor") },
        true,
      );
      if (!parsed.ok) return { status: 400, error: "invalid_request" };
      const page = await listProposals(tx, auth.userId, parsed.query);
      if (page.kind === "forbidden") return { status: 403, error: "forbidden" };
      return { status: 200, body: { proposals: page.proposals, nextCursor: page.nextCursor } };
    }),
  );

  return app;
}
