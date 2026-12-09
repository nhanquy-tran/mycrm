import type { Hono } from "hono";
import type { TimelineEntryView } from "@mycrm/shared";
import type { AppEnv } from "../../app";

export type TimelineRecordKind = "contacts" | "companies" | "deals";
export type TimelineCursor = { at: string; kind: TimelineEntryView["kind"]; id: string };

// each read returns up to `limit` entries strictly older than `before` by (at, kind, id), newest first
export type TimelineSources = {
  loadRecord(workspaceId: string, kind: TimelineRecordKind, id: string): Promise<{ emails: string[] } | null>;
  mail(workspaceId: string, addresses: string[], before: TimelineCursor | null, limit: number): Promise<TimelineEntryView[]>;
  notes(workspaceId: string, kind: TimelineRecordKind, id: string, before: TimelineCursor | null, limit: number): Promise<TimelineEntryView[]>;
  changes(workspaceId: string, kind: TimelineRecordKind, id: string, before: TimelineCursor | null, limit: number): Promise<TimelineEntryView[]>;
};

export function mountTimeline(app: Hono<AppEnv>, sources: TimelineSources): void {
  void app;
  void sources;
  throw new Error("not implemented");
}
