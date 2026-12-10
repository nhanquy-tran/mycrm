import type pg from "pg";

export type EventSummary = { transcriptId: string; pointCount: number; points: { text: string; cites: number[] }[] };

export async function listEventSummaries(_pool: pg.Pool, _workspaceId: string, _eventIds: string[]): Promise<Map<string, EventSummary>> {
  throw new Error("not implemented");
}
