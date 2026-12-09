import type pg from "pg";
import type { Actor } from "@mycrm/shared";
import { lockMailbox } from "../connections";
import { withWorkspace } from "../workspaces";
import { insertHeldItemRow, type CaptureItemInput } from "./store";

export type SyncChannel = "gmail" | "calendar";
export type SyncCursor = { cursor: string; updatedAt: Date };
export type CalendarEventInput = {
  sourceId: string;
  status: "confirmed" | "cancelled";
  summary: string | null;
  allDay: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
  attendees?: string[];
};

export type CaptureSyncStore = {
  getCursor(workspaceId: string, accountEmail: string, channel: SyncChannel): Promise<SyncCursor | null>;
  setCursor(workspaceId: string, accountEmail: string, channel: SyncChannel, cursor: string | null): Promise<void>;
  upsertCalendarEvent(workspaceId: string, accountEmail: string, event: CalendarEventInput): Promise<void>;
  insertHeldItem(workspaceId: string, accountEmail: string, item: CaptureItemInput): Promise<void>;
};

const SYSTEM: Actor = { kind: "system", id: null };

export function captureSyncStore(pool: pg.Pool): CaptureSyncStore {
  // A sync may have read its targets before a disconnect purged them: write only while a connection still uses the
  // mailbox, under the lock the purge takes, so purged data never comes back.
  const whileConnected = (workspaceId: string, accountEmail: string, write: (c: pg.PoolClient) => Promise<unknown>) =>
    withWorkspace(
      pool,
      workspaceId,
      async (c) => {
        if (await lockMailbox(c, workspaceId, accountEmail)) await write(c);
      },
      SYSTEM,
    );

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
      await whileConnected(workspaceId, accountEmail, (c) =>
        c.query(
          `insert into capture_sync_state (workspace_id, account_email, channel, cursor)
           values ($1, $2, $3, $4)
           on conflict (workspace_id, account_email, channel)
           do update set cursor = excluded.cursor, updated_at = now()`,
          [workspaceId, accountEmail, channel, cursor],
        ),
      );
    },

    async upsertCalendarEvent(workspaceId, accountEmail, e) {
      await whileConnected(workspaceId, accountEmail, (c) =>
        c.query(
          `insert into capture_calendar_events (workspace_id, account_email, source_id, status, summary, all_day, starts_at, ends_at, attendees)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           on conflict (workspace_id, account_email, source_id)
           do update set status = excluded.status, summary = excluded.summary, all_day = excluded.all_day,
             starts_at = excluded.starts_at, ends_at = excluded.ends_at, attendees = excluded.attendees, synced_at = now()`,
          [workspaceId, accountEmail, e.sourceId, e.status, e.summary, e.allDay, e.startsAt, e.endsAt, e.attendees ?? []],
        ),
      );
    },

    async insertHeldItem(workspaceId, accountEmail, item) {
      await whileConnected(workspaceId, accountEmail, (c) => insertHeldItemRow(c, workspaceId, item));
    },
  };
}
