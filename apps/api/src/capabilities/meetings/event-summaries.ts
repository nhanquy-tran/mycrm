import type pg from "pg";
import { withWorkspace } from "../workspaces";

export type EventSummary = { transcriptId: string; pointCount: number; points: { text: string; cites: number[] }[] };

export async function listEventSummaries(pool: pg.Pool, workspaceId: string, eventIds: string[]): Promise<Map<string, EventSummary>> {
  const found = new Map<string, EventSummary>();
  if (eventIds.length === 0) return found;
  const rows = await withWorkspace(
    pool,
    workspaceId,
    async (c) =>
      (
        await c.query(
          `select distinct on (t.calendar_event_id) t.calendar_event_id::text as event_id, t.id::text as transcript_id, s.points
           from transcripts t
           join transcript_summaries s on s.transcript_id = t.id and s.workspace_id = t.workspace_id
           where t.workspace_id = $1 and t.calendar_event_id = any($2::uuid[])
             and s.status = 'done' and jsonb_typeof(s.points) = 'array' and jsonb_array_length(s.points) > 0
           order by t.calendar_event_id, t.created_at desc, t.id desc`,
          [workspaceId, eventIds],
        )
      ).rows as { event_id: string; transcript_id: string; points: { text: string; cites: number[] }[] }[],
  );
  for (const r of rows) {
    found.set(r.event_id, {
      transcriptId: r.transcript_id,
      pointCount: r.points.length,
      points: r.points.map((p) => ({ text: p.text, cites: p.cites })),
    });
  }
  return found;
}
