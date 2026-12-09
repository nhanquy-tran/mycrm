import { Hono } from "hono";
import type pg from "pg";
import type { AiRouter } from "@mycrm/ai";
import type { FollowUpDraftView } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { getDealFollowUpContext, type DealFollowUpContext } from "../records";
import { requireRole, withWorkspace } from "../workspaces";
import { draftFollowUp, proposeFollowUp, validSubmission, type SendMailResult } from "./followup";

export type { SendMailResult } from "./followup";
export type FollowUpDeps = {
  pool: pg.Pool;
  ai: AiRouter;
  proposeSendMail: (client: pg.PoolClient, input: unknown) => Promise<SendMailResult>;
  sentStyle: (userId: string) => Promise<{ subject: string; snippet: string }[]>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STATUS: Record<string, 400 | 403 | 409 | 503> = {
  scope_missing: 409,
  recipient_not_contact: 409,
  refused: 403,
  invalid_request: 400,
  unavailable: 503,
};

export function followUpRoutes(deps: FollowUpDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.post("/briefs/deals/:id/followup-draft", requireRole("member"), async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const session = c.get("session");

    let ctx: DealFollowUpContext | null;
    try {
      ctx = await withWorkspace(deps.pool, session.workspaceId, (client) => getDealFollowUpContext(client, id), {
        kind: "person",
        id: session.userId,
      });
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
    if (!ctx) return c.json({ error: "not_found" }, 404);
    if (!ctx.contactEmail) return c.json({ error: "no_recipient" }, 409);

    let samples: { subject: string; snippet: string }[];
    try {
      samples = await deps.sentStyle(session.userId);
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
    const result = await draftFollowUp(deps.ai, session.workspaceId, ctx, samples);
    if (!result.ok) return c.json({ error: "unavailable" }, 503);
    const view: FollowUpDraftView = { subject: result.draft.subject, to: ctx.contactEmail, body: result.draft.body };
    return c.json(view);
  });

  app.post("/briefs/deals/:id/followup", requireRole("member"), async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const session = c.get("session");

    let parsed: unknown;
    try {
      parsed = await c.req.json();
    } catch {
      return c.json({ error: "invalid_request" }, 400);
    }
    const { subject, body } = (parsed && typeof parsed === "object" ? parsed : {}) as { subject?: unknown; body?: unknown };
    if (!validSubmission(subject, body)) return c.json({ error: "invalid_request" }, 400);

    try {
      const outcome = await withWorkspace(
        deps.pool,
        session.workspaceId,
        async (client) => {
          const ctx = await getDealFollowUpContext(client, id);
          if (!ctx) return { status: 404 as const };
          if (!ctx.contactEmail) return { status: 409 as const };
          const sent = await proposeFollowUp(client, deps.proposeSendMail, {
            fromUserId: session.userId,
            dealId: id,
            dealName: ctx.dealName,
            to: ctx.contactEmail,
            subject,
            body: body as string,
          });
          return { status: 200 as const, sent };
        },
        { kind: "person", id: session.userId },
      );
      if (outcome.status === 404) return c.json({ error: "not_found" }, 404);
      if (outcome.status === 409) return c.json({ error: "no_recipient" }, 409);
      if (!outcome.sent.ok) {
        const status = STATUS[outcome.sent.error];
        return status ? c.json({ error: outcome.sent.error }, status) : c.json({ error: "unavailable" }, 503);
      }
      return c.json({ proposalId: outcome.sent.proposalId }, 201);
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  return app;
}
