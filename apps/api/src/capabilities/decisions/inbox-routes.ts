import { Hono } from "hono";
import type { Context } from "hono";
import type pg from "pg";
import type { AppEnv } from "../../app";
import { requireRole, withWorkspace } from "../workspaces";
import { decide, decideInSavepoint, type Outcome } from "./decide";
import { listProposals, parseProposalQuery } from "./proposal-list";
import { undoProposal } from "./undo";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BATCH = 50;

const unavailable = (c: Context<AppEnv>) => c.json({ error: "unavailable" }, 503);

function singleAnswer(c: Context<AppEnv>, id: string, result: Outcome) {
  switch (result.outcome) {
    case "done":
      return c.json({ id, status: "done" });
    case "rejected":
      return c.json({ id, status: "rejected" });
    case "not_found":
      return c.json({ error: "not_found" }, 404);
    case "not_pending":
      return c.json({ error: "not_pending" }, 409);
    case "no_handler":
      return c.json({ error: "no_handler" }, 409);
    case "stale":
      return c.json({ error: "stale", reason: result.reason }, 409);
    case "refused":
      return c.json({ error: "admission_refused" }, 403);
    case "failed":
      return c.json({ error: "handler_failed" }, 503);
    case "unavailable":
      return unavailable(c);
  }
}

export function inboxRoutes(pool: pg.Pool): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/proposals", requireRole("member"), async (c) => {
    const parsed = parseProposalQuery(
      { status: c.req.query("status"), limit: c.req.query("limit"), cursor: c.req.query("cursor") },
      false,
    );
    if (!parsed.ok) return c.json({ error: parsed.error }, 400);

    const session = c.get("session");
    try {
      const page = await withWorkspace(
        pool,
        session.workspaceId,
        (client) => listProposals(client, session.userId, parsed.query),
        { kind: "person", id: session.userId },
      );
      if (page.kind === "forbidden") return c.json({ error: "forbidden" }, 403);
      return c.json({ proposals: page.proposals, nextCursor: page.nextCursor });
    } catch {
      return unavailable(c);
    }
  });

  app.post("/proposals/:id/undo", requireRole("member"), async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const session = c.get("session");
    try {
      const result = await withWorkspace(
        pool,
        session.workspaceId,
        (client) => undoProposal(client, session.userId, id.toLowerCase()),
        { kind: "person", id: session.userId },
      );
      switch (result.outcome) {
        case "undone":
          return c.json({ id, status: "undone" });
        case "not_found":
          return c.json({ error: "not_found" }, 404);
        case "not_undoable":
        case "no_undo":
        case "changed_since":
          return c.json({ error: result.outcome }, 409);
        case "refused":
          return c.json({ error: "admission_refused" }, 403);
        case "failed":
          return c.json({ error: "undo_failed" }, 503);
        case "unavailable":
          return unavailable(c);
      }
    } catch {
      return unavailable(c);
    }
  });

  for (const mode of ["approve", "reject"] as const) {
    app.post(`/proposals/:id/${mode}`, requireRole("member"), async (c) => {
      const id = c.req.param("id");
      if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
      const session = c.get("session");
      try {
        const result = await withWorkspace(
          pool,
          session.workspaceId,
          (client) => decide(client, session.userId, id.toLowerCase(), mode),
          { kind: "person", id: session.userId },
        );
        return singleAnswer(c, id, result);
      } catch {
        return unavailable(c);
      }
    });

    app.post(`/proposals/${mode}`, requireRole("member"), async (c) => {
      const body = (await c.req.json().catch(() => null)) as { ids?: unknown } | null;
      const raw = body?.ids;
      if (!Array.isArray(raw) || !raw.every((v) => typeof v === "string" && UUID.test(v))) {
        return c.json({ error: "invalid_request" }, 400);
      }
      const ids = [...new Set((raw as string[]).map((v) => v.toLowerCase()))];
      if (ids.length < 1 || ids.length > MAX_BATCH) return c.json({ error: "invalid_request" }, 400);
      const session = c.get("session");
      try {
        const results = await withWorkspace(
          pool,
          session.workspaceId,
          async (client) => {
            const out: { id: string; outcome: string }[] = [];
            for (const id of ids) {
              const result = await decideInSavepoint(client, session.userId, id, mode);
              out.push({ id, outcome: result.outcome === "unavailable" ? "failed" : result.outcome });
            }
            return out;
          },
          { kind: "person", id: session.userId },
        );
        return c.json({ results });
      } catch {
        return unavailable(c);
      }
    });
  }

  return app;
}
