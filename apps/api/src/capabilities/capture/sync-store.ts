import type pg from "pg";
import type { Actor } from "@mycrm/shared";
import { withWorkspace } from "../workspaces";

export type SyncChannel = "gmail" | "calendar";
export type SyncCursor = { cursor: string; updatedAt: Date };
export type CalendarEventInput = {
  sourceId: string;
  status: "confirmed" | "cancelled";
  summary: string | null;
  allDay: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
};

export type CaptureSyncStore = {
  getCursor(workspaceId: string, accountEmail: string, channel: SyncChannel): Promise<SyncCursor | null>;
  setCursor(workspaceId: string, accountEmail: string, channel: SyncChannel, cursor: string | null): Promise<void>;
  upsertCalendarEvent(workspaceId: string, accountEmail: string, event: CalendarEventInput): Promise<void>;
};

const SYSTEM: Actor = { kind: "system", id: null };

export function captureSyncStore(pool: pg.Pool): CaptureSyncStore {
  return {
    async getCursor(workspaceId, accountEmail, channel) {
      const r = await withWorkspace(
        pool,
        workspaceId,
        (c) =>
          c.query<{ cursor: string | null; updated_at: Date }>(
            "select cursor, updated_at from capture_sync_state where workspace_id = $1 and account_email = $2 and channel = $3",
            [workspaceId, accountEmail, channel],
          ),
        SYSTEM,
      );
      const row = r.rows[0];
      return row?.cursor ? { cursor: row.cursor, updatedAt: row.updated_at } : null;
    },

    async setCursor(workspaceId, accountEmail, channel, cursor) {
      await withWorkspace(
        pool,
        workspaceId,
        (c) =>
          c.query(
            `insert into capture_sync_state (workspace_id, account_email, channel, cursor)
             values ($1, $2, $3, $4)
             on conflict (workspace_id, account_email, channel)
             do update set cursor = excluded.cursor, updated_at = now()`,
            [workspaceId, accountEmail, channel, cursor],
          ),
        SYSTEM,
      );
    },

    async upsertCalendarEvent(workspaceId, accountEmail, e) {
      await withWorkspace(
        pool,
        workspaceId,
        (c) =>
          c.query(
            `insert into capture_calendar_events (workspace_id, account_email, source_id, status, summary, all_day, starts_at, ends_at)
             values ($1, $2, $3, $4, $5, $6, $7, $8)
             on conflict (workspace_id, account_email, source_id)
             do update set status = excluded.status, summary = excluded.summary, all_day = excluded.all_day,
               starts_at = excluded.starts_at, ends_at = excluded.ends_at, synced_at = now()`,
            [workspaceId, accountEmail, e.sourceId, e.status, e.summary, e.allDay, e.startsAt, e.endsAt],
          ),
        SYSTEM,
      );
    },
  };
}
