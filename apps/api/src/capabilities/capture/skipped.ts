import type pg from "pg";
import type { Actor } from "@mycrm/shared";
import { withWorkspace } from "../workspaces";
import { EXCLUSION_MATCH } from "./search";

const SYSTEM: Actor = { kind: "system", id: null };
const MAX_CLAIM = 20;

export type SkippedItem = { id: string; sourceId: string };

export async function expireOldSkipped(pool: pg.Pool, workspaceId: string): Promise<number> {
  const res = await withWorkspace(
    pool,
    workspaceId,
    (c) =>
      c.query(
        `update capture_items set resolve_state = 'expired'
         where workspace_id = $1 and resolve_state = 'extraction_skipped' and received_at < now() - interval '30 days'`,
        [workspaceId],
      ),
    SYSTEM,
  );
  return res.rowCount ?? 0;
}

// Mail from an excluded sender is settled here and never returned; the rest is leased for 5 minutes, oldest first.
export async function claimSkippedItems(pool: pg.Pool, workspaceId: string, limit: number): Promise<SkippedItem[]> {
  return withWorkspace(
    pool,
    workspaceId,
    async (c) => {
      await c.query(
        `update capture_items i set resolve_state = 'resolved', resolve_error = 'excluded'
         where i.workspace_id = $1 and i.status = 'released' and i.resolve_state = 'extraction_skipped'
           and exists (select 1 from capture_exclusions e where ${EXCLUSION_MATCH})`,
        [workspaceId],
      );
      const res = await c.query<{ id: string; source_id: string; received_at: Date }>(
        `with picked as (
           select id from capture_items
           where workspace_id = $1 and status = 'released' and resolve_state = 'extraction_skipped'
             and received_at >= now() - interval '30 days'
             and (resolve_claimed_at is null or resolve_claimed_at < now() - interval '5 minutes')
           order by received_at, id
           limit $2
           for update skip locked
         )
         update capture_items i set resolve_claimed_at = now()
         from picked where i.id = picked.id
         returning i.id::text as id, i.source_id, i.received_at`,
        [workspaceId, Math.max(0, Math.min(limit, MAX_CLAIM))],
      );
      return res.rows
        .sort((a, b) => a.received_at.getTime() - b.received_at.getTime() || a.id.localeCompare(b.id))
        .map((r) => ({ id: r.id, sourceId: r.source_id }));
    },
    SYSTEM,
  );
}

export async function settleSkippedItem(
  pool: pg.Pool,
  workspaceId: string,
  itemId: string,
  state: "resolved" | "extraction_skipped",
  error: string | null,
): Promise<void> {
  await withWorkspace(
    pool,
    workspaceId,
    (c) =>
      c.query(
        `update capture_items set resolve_state = $3, resolve_error = $4
         where workspace_id = $1 and id = $2 and resolve_state = 'extraction_skipped'`,
        [workspaceId, itemId, state, error === null ? null : error.slice(0, 64)],
      ),
    SYSTEM,
  );
}

export async function releaseSkippedClaims(pool: pg.Pool, workspaceId: string, itemIds: readonly string[]): Promise<void> {
  if (itemIds.length === 0) return;
  await withWorkspace(
    pool,
    workspaceId,
    (c) =>
      c.query(
        `update capture_items set resolve_claimed_at = null
         where workspace_id = $1 and id = any($2::uuid[]) and resolve_state = 'extraction_skipped'`,
        [workspaceId, [...itemIds]],
      ),
    SYSTEM,
  );
}
