import type pg from "pg";
import type { TimelineEntryView } from "@mycrm/shared";

export type MeetingMatch = { addresses: string[]; domains: string[] };
export type MeetingBefore = { at: string; kind: string; id: string };

// stub: the developer implements the read (REC-71..75)
export async function listMeetings(
  pool: pg.Pool,
  workspaceId: string,
  match: MeetingMatch,
  before: MeetingBefore | null,
  limit: number,
): Promise<TimelineEntryView[]> {
  throw new Error(`not implemented ${String(pool && workspaceId && match && before && limit)}`);
}
