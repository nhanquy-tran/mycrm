import type pg from "pg";
import type { TimelineEntryView } from "@mycrm/shared";
import { withWorkspace } from "../workspaces";

export type MeetingMatch = { addresses: string[]; domains: string[] };
export type MeetingBefore = { at: string; kind: string; id: string };

const AT = `(starts_at at time zone 'UTC')`;
const FORMAT = `'YYYY-MM-DD"T"HH24:MI:SS.US'`;

// confirmed events with an attendee in `addresses` or on one of `domains` (both already lower-cased), newest first by (at, kind, id)
export async function listMeetings(
  pool: pg.Pool,
  workspaceId: string,
  match: MeetingMatch,
  before: MeetingBefore | null,
  limit: number,
): Promise<TimelineEntryView[]> {
  if (match.addresses.length === 0 && match.domains.length === 0) return [];
  const params: unknown[] = [workspaceId, match.addresses, match.domains];
  let keyset = "";
  if (before) {
    params.push(before.at);
    const at = `$${params.length}::timestamp`;
    if (before.kind === "meeting") {
      params.push(before.id);
      keyset = `and (${AT} < ${at} or (${AT} = ${at} and id::text collate "C" < $${params.length}::text))`;
    } else {
      keyset = before.kind > "meeting" ? `and ${AT} <= ${at}` : `and ${AT} < ${at}`;
    }
  }
  params.push(limit);
  const sql = `select id::text as id, summary, all_day,
                      to_char(${AT}, ${FORMAT}) as at,
                      to_char(ends_at at time zone 'UTC', ${FORMAT}) as ends
               from capture_calendar_events
               where workspace_id = $1 and status = 'confirmed' and starts_at is not null
                 and (attendees && $2::text[]
                      or exists (select 1 from unnest(attendees) a
                                 where a like '%@%' and substring(a from '[^@]*$') = any($3::text[])))
                 ${keyset}
               order by ${AT} desc, id::text collate "C" desc
               limit $${params.length}`;
  const rows = await withWorkspace(
    pool,
    workspaceId,
    async (c) => (await c.query(sql, params)).rows as { id: string; summary: string | null; all_day: boolean; at: string; ends: string }[],
  );
  return rows.map((r) => ({
    kind: "meeting",
    id: `meeting:${r.id}`,
    at: r.at,
    summary: r.summary,
    startsAt: r.at,
    endsAt: r.ends,
    allDay: r.all_day,
  }));
}
