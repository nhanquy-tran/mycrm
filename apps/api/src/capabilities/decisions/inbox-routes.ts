import { Hono } from "hono";
import type { Context } from "hono";
import type pg from "pg";
import type { ActionClass, ProposalSourceType, ProposalStatus, ProposalView } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { requireRole, withWorkspace } from "../workspaces";
import { decide, decideInSavepoint, type Outcome } from "./decide";
import { hasUndo, undoProposal } from "./undo";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMESTAMP = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?[+-]\d\d(:\d\d)?$/;
const STATUSES: readonly ProposalStatus[] = ["pending", "approved", "rejected", "done", "undone"];
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MAX_BATCH = 50;

type ListRow = {
  id: string;
  action_class: ActionClass;
  summary: string;
  source_type: ProposalSourceType;
  source_id: string;
  evidence_quote: string;
  status: ProposalStatus;
  created_at: Date;
  created_text: string;
  decided_by: string | null;
  decided_at: Date | null;
  reject_reason: string | null;
  has_inverse: boolean;
  undone_by: string | null;
  undone_at: Date | null;
};

const view = (r: ListRow): ProposalView => ({
  id: r.id,
  actionClass: r.action_class,
  summary: r.summary,
  sourceType: r.source_type,
  sourceId: r.source_id,
  evidenceQuote: r.evidence_quote,
  status: r.status,
  createdAt: r.created_at.toISOString(),
  decidedBy: r.decided_by,
  decidedAt: r.decided_at ? r.decided_at.toISOString() : null,
  rejectReason: r.reject_reason,
  undoable: r.status === "done" && r.has_inverse && hasUndo(r.action_class),
  undoneBy: r.undone_by,
  undoneAt: r.undone_at ? r.undone_at.toISOString() : null,
});

const encodeCursor = (r: ListRow) => Buffer.from(`${r.created_text}|${r.id}`).toString("base64url");

function decodeCursor(raw: string): { at: string; id: string } | null {
  const text = Buffer.from(raw, "base64url").toString("utf8");
  const [at, id, ...rest] = text.split("|");
  if (!at || !id || rest.length > 0 || !TIMESTAMP.test(at) || !UUID.test(id)) return null;
  return { at, id };
}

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
    const status = c.req.query("status");
    if (status !== undefined && !STATUSES.includes(status as ProposalStatus)) return c.json({ error: "invalid_request" }, 400);
    const rawLimit = c.req.query("limit");
    let limit = DEFAULT_LIMIT;
    if (rawLimit !== undefined) {
      if (!/^\d+$/.test(rawLimit) || Number(rawLimit) < 1) return c.json({ error: "invalid_request" }, 400);
      limit = Math.min(Number(rawLimit), MAX_LIMIT);
    }
    const rawCursor = c.req.query("cursor");
    const cursor = rawCursor === undefined ? null : decodeCursor(rawCursor);
    if (rawCursor !== undefined && !cursor) return c.json({ error: "invalid_cursor" }, 400);

    const session = c.get("session");
    try {
      const rows = await withWorkspace(
        pool,
        session.workspaceId,
        async (client) =>
          (
            await client.query<ListRow>(
              `select id, action_class, summary, source_type, source_id, evidence_quote, status, created_at,
                      created_at::text as created_text, decided_by, decided_at, reject_reason,
                      inverse is not null as has_inverse, undone_by, undone_at
                 from proposals
                where ($1::text is null or status = $1)
                  and ($2::timestamptz is null or (created_at, id) < ($2::timestamptz, $3::uuid))
                order by created_at desc, id desc
                limit $4`,
              [status ?? null, cursor?.at ?? null, cursor?.id ?? null, limit + 1],
            )
          ).rows,
        { kind: "person", id: session.userId },
      );
      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      return c.json({
        proposals: page.map(view),
        nextCursor: rows.length > limit && last ? encodeCursor(last) : null,
      });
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
