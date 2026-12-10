import type pg from "pg";
import type { ActionClass, ProposalSourceType, ProposalStatus, ProposalView } from "@mycrm/shared";
import { roleAllows } from "../workspaces";
import { hasUndo } from "./undo";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMESTAMP = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?[+-]\d\d(:\d\d)?$/;
const STATUSES: readonly ProposalStatus[] = ["pending", "approved", "rejected", "done", "undone"];
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

type ListRow = {
  id: string;
  action_class: ActionClass;
  summary: string;
  source_type: ProposalSourceType;
  source_id: string;
  evidence_quote: string | null;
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

export type ProposalQuery = { status: ProposalStatus | null; limit: number; cursor: { at: string; id: string } | null };
export type ProposalQueryResult = { ok: true; query: ProposalQuery } | { ok: false; error: "invalid_request" | "invalid_cursor" };

// `strictLimit` rejects a limit outside 1..100; otherwise a large limit is clamped (the inbox).
export function parseProposalQuery(
  raw: { status: string | undefined; limit: string | undefined; cursor: string | undefined },
  strictLimit: boolean,
): ProposalQueryResult {
  if (raw.status !== undefined && !STATUSES.includes(raw.status as ProposalStatus)) return { ok: false, error: "invalid_request" };
  let limit = DEFAULT_LIMIT;
  if (raw.limit !== undefined) {
    if (!/^\d+$/.test(raw.limit) || Number(raw.limit) < 1) return { ok: false, error: "invalid_request" };
    if (strictLimit && Number(raw.limit) > MAX_LIMIT) return { ok: false, error: "invalid_request" };
    limit = Math.min(Number(raw.limit), MAX_LIMIT);
  }
  const cursor = raw.cursor === undefined ? null : decodeCursor(raw.cursor);
  if (raw.cursor !== undefined && !cursor) return { ok: false, error: strictLimit ? "invalid_request" : "invalid_cursor" };
  return { ok: true, query: { status: (raw.status as ProposalStatus | undefined) ?? null, limit, cursor } };
}

export type ProposalPage = { kind: "ok"; proposals: ProposalView[]; nextCursor: string | null } | { kind: "forbidden" };

// The inbox rule lives here so every surface shares it: only members and admins read proposals; a read failure throws.
export async function listProposals(tx: pg.PoolClient, userId: string, query: ProposalQuery): Promise<ProposalPage> {
  const member = await tx.query<{ role: string }>(
    "select role from workspace_members where user_id = $1 and workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid",
    [userId],
  );
  const role = member.rows[0]?.role;
  if (!role || !roleAllows(role, "member")) return { kind: "forbidden" };
  const rows = (
    await tx.query<ListRow>(
      `select id, action_class, summary, source_type, source_id, evidence_quote, status, created_at,
              created_at::text as created_text, decided_by, decided_at, reject_reason,
              inverse is not null as has_inverse, undone_by, undone_at
         from proposals
        where ($1::text is null or status = $1)
          and ($2::timestamptz is null or (created_at, id) < ($2::timestamptz, $3::uuid))
        order by created_at desc, id desc
        limit $4`,
      [query.status, query.cursor?.at ?? null, query.cursor?.id ?? null, query.limit + 1],
    )
  ).rows;
  const page = rows.slice(0, query.limit);
  const last = page[page.length - 1];
  return { kind: "ok", proposals: page.map(view), nextCursor: rows.length > query.limit && last ? encodeCursor(last) : null };
}
