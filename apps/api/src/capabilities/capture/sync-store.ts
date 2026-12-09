/* eslint-disable @typescript-eslint/no-unused-vars -- stub until implemented */
import type pg from "pg";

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

export function captureSyncStore(_pool: pg.Pool): CaptureSyncStore {
  throw new Error("not implemented");
}
