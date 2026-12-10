import type pg from "pg";

const OBJECT_TYPES = ["contacts", "companies", "deals"] as const;

export type HubspotSyncStatusEntry = {
  objectType: (typeof OBJECT_TYPES)[number];
  linked: number;
  skipped: number;
  lastSyncedAt: string | null;
  lastError: string | null;
  updatedAt: string | null;
};

type StateRow = { object_type: string; skipped: number; last_error: string | null; last_synced_at: Date | null; updated_at: Date };
type CountRow = { object_type: string; linked: number };

export async function readHubspotSyncStatus(client: pg.PoolClient, workspaceId: string): Promise<HubspotSyncStatusEntry[]> {
  const state = await client.query<StateRow>(
    `select object_type, skipped, last_error, last_synced_at, updated_at
       from hubspot_sync_state where workspace_id = $1`,
    [workspaceId],
  );
  const counts = await client.query<CountRow>(
    `select object_type, count(*)::int as linked
       from hubspot_links
      where workspace_id = $1 and archived_at is null and record_deleted_at is null
      group by object_type`,
    [workspaceId],
  );
  return OBJECT_TYPES.map((objectType) => {
    const s = state.rows.find((r) => r.object_type === objectType);
    return {
      objectType,
      linked: counts.rows.find((r) => r.object_type === objectType)?.linked ?? 0,
      skipped: s?.skipped ?? 0,
      lastSyncedAt: s?.last_synced_at ? s.last_synced_at.toISOString() : null,
      lastError: s?.last_error ?? null,
      updatedAt: s ? s.updated_at.toISOString() : null,
    };
  });
}
