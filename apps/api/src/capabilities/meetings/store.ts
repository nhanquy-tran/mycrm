import type { AiRouter } from "@mycrm/ai";
import type pg from "pg";
import { existingContactEmails } from "../records";
import { withWorkspace } from "../workspaces";
import type { TranscriptFormat, TranscriptSegment } from "./types";

export type TranscriptView = {
  id: string;
  title: string;
  format: string;
  skippedCount: number;
  calendarEventId: string | null;
  dealId: string | null;
  uploadedBy: string | null;
  createdAt: string;
  matchedAttendees: string[];
};

export type SegmentView = { position: number; speaker: string; start_seconds: number; text: string };

export type Scope = { workspaceId: string; userId: string; role: string };

export type StoreInput = Scope & {
  title: string;
  format: TranscriptFormat;
  skipped: number;
  segments: TranscriptSegment[];
  calendarEventId: string | null;
  dealId: string | null;
};

type Row = {
  id: string;
  title: string;
  format: string;
  skipped_count: number;
  calendar_event_id: string | null;
  deal_id: string | null;
  uploaded_by: string | null;
  created_at: Date;
  cursor_at?: string;
  attendees: string[] | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: string): boolean => UUID.test(v);

const COLUMNS = `t.id, t.title, t.format, t.skipped_count, t.calendar_event_id, t.deal_id, t.uploaded_by, t.created_at,
  t.created_at::text as cursor_at, (select e.attendees from capture_calendar_events e where e.id = t.calendar_event_id) as attendees`;

async function view(client: pg.PoolClient, r: Row): Promise<TranscriptView> {
  const attendees = r.attendees ?? [];
  const matched = attendees.length > 0 ? new Set(await existingContactEmails(client, attendees)) : new Set<string>();
  return {
    id: r.id,
    title: r.title,
    format: r.format,
    skippedCount: r.skipped_count,
    calendarEventId: r.calendar_event_id,
    dealId: r.deal_id,
    uploadedBy: r.uploaded_by,
    createdAt: r.created_at.toISOString(),
    matchedAttendees: attendees.filter((a) => matched.has(a.trim().toLowerCase())),
  };
}

export async function storeTranscript(pool: pg.Pool, input: StoreInput): Promise<{ ok: true; transcript: TranscriptView } | { ok: false; error: "not_found" }> {
  try {
    return await withWorkspace(
      pool,
      input.workspaceId,
      async (client) => {
        await client.query("select set_config('app.user_id', $1, true)", [input.userId]);
        const ins = await client.query<{ id: string }>(
          `insert into transcripts (workspace_id, uploaded_by, title, format, skipped_count, calendar_event_id, deal_id)
           values ($1, $2, $3, $4, $5, $6, $7) returning id`,
          [input.workspaceId, input.userId, input.title, input.format, input.skipped, input.calendarEventId, input.dealId],
        );
        const id = ins.rows[0]?.id as string;
        await client.query(
          `insert into transcript_segments (workspace_id, transcript_id, position, speaker, start_seconds, text)
           select $1, $2, p, s, t, x from unnest($3::int[], $4::text[], $5::float8[], $6::text[]) as u(p, s, t, x)`,
          [
            input.workspaceId,
            id,
            input.segments.map((_, i) => i),
            input.segments.map((s) => s.speaker),
            input.segments.map((s) => s.start_seconds),
            input.segments.map((s) => s.text),
          ],
        );
        const r = await client.query<Row>(`select ${COLUMNS} from transcripts t where t.id = $1`, [id]);
        return { ok: true as const, transcript: await view(client, r.rows[0] as Row) };
      },
      { kind: "person", id: input.userId },
    );
  } catch (err) {
    const code = (err as { code?: string }).code;
    // a link to an event or deal that is missing or in another workspace
    if (code === "23503" || code === "42501") return { ok: false, error: "not_found" };
    throw err;
  }
}

export async function getTranscript(pool: pg.Pool, scope: Scope, id: string): Promise<TranscriptView | null> {
  if (!isUuid(id)) return null;
  return withWorkspace(pool, scope.workspaceId, async (client) => {
    const r = await client.query<Row>(`select ${COLUMNS} from transcripts t where t.id = $1`, [id]);
    return r.rows[0] ? view(client, r.rows[0]) : null;
  });
}

export async function listTranscripts(
  pool: pg.Pool,
  scope: Scope,
  opts: { limit: number; cursor: { at: string; id: string } | null; dealId?: string | null },
): Promise<{ items: TranscriptView[]; nextCursor: string | null }> {
  return withWorkspace(pool, scope.workspaceId, async (client) => {
    const params: unknown[] = [opts.limit + 1];
    const conds: string[] = [];
    if (opts.dealId) {
      params.push(scope.workspaceId, opts.dealId);
      conds.push(`t.workspace_id = $${params.length - 1}`, `t.deal_id = $${params.length}::uuid`);
    }
    if (opts.cursor) {
      params.push(opts.cursor.at, opts.cursor.id);
      conds.push(`(t.created_at, t.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
    }
    const where = conds.length ? `where ${conds.join(" and ")}` : "";
    const r = await client.query<Row>(`select ${COLUMNS} from transcripts t ${where} order by t.created_at desc, t.id desc limit $1`, params);
    const page = r.rows.slice(0, opts.limit);
    const items: TranscriptView[] = [];
    for (const row of page) items.push(await view(client, row));
    const last = page[page.length - 1];
    const more = r.rows.length > opts.limit && last;
    const nextCursor = more ? Buffer.from(JSON.stringify({ at: last.cursor_at, id: last.id })).toString("base64url") : null;
    return { items, nextCursor };
  });
}

export function parseCursor(raw: string): { at: string; id: string } | null {
  try {
    const v = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as { at?: unknown; id?: unknown };
    if (typeof v.at !== "string" || typeof v.id !== "string" || !isUuid(v.id) || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d{1,6})?[+-]\d\d(:\d\d)?$/.test(v.at)) return null;
    return { at: v.at, id: v.id };
  } catch {
    return null;
  }
}

export async function listSegments(
  pool: pg.Pool,
  scope: Scope,
  id: string,
  opts: { after: number; limit: number },
): Promise<{ items: SegmentView[]; nextAfter: number | null } | null> {
  if (!isUuid(id)) return null;
  return withWorkspace(pool, scope.workspaceId, async (client) => {
    const t = await client.query("select 1 from transcripts where id = $1", [id]);
    if (t.rows.length === 0) return null;
    const r = await client.query<SegmentView>(
      `select position, speaker, start_seconds, text from transcript_segments
        where transcript_id = $1 and position > $2 order by position limit $3`,
      [id, opts.after, opts.limit + 1],
    );
    const items = r.rows.slice(0, opts.limit);
    const last = items[items.length - 1];
    return { items, nextAfter: r.rows.length > opts.limit && last ? last.position : null };
  });
}

export async function deleteTranscript(pool: pg.Pool, scope: Scope, id: string): Promise<"deleted" | "forbidden" | "not_found"> {
  if (!isUuid(id)) return "not_found";
  return withWorkspace(
    pool,
    scope.workspaceId,
    async (client) => {
      const del = await client.query(
        "delete from transcripts where id = $1 and (uploaded_by = $2 or $3 = 'admin')",
        [id, scope.userId, scope.role],
      );
      if (del.rowCount) return "deleted" as const;
      const exists = await client.query("select 1 from transcripts where id = $1", [id]);
      return exists.rows.length > 0 ? ("forbidden" as const) : ("not_found" as const);
    },
    { kind: "person", id: scope.userId },
  );
}

export type MeetingDeps = {
  storeTranscript?: typeof storeTranscript;
  deleteTranscript?: typeof deleteTranscript;
  ai?: AiRouter;
};
