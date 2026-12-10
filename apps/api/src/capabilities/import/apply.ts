import type pg from "pg";
import { recordImportApply } from "../audit";
import { admit } from "../decisions";
import { personEditedFields } from "../evidence";
import { applyImportRows, type ImportApplyObject, type ImportRowInput, type ImportRowResult } from "../records";
import { withWorkspace } from "../workspaces";
import { ImportRefusal } from "./preview";

export type ApplyCounts = { applied: number; skipped: number; failed: number };
export type ApplyResult = { id: string; status: "committed" | "partial"; counts: ApplyCounts };

const CHUNK = 500;

type Claimed = { object: ImportApplyObject; rowCount: number; errorCount: number };
type StoredRow = ImportRowInput & { rowNumber: number };

async function claim(pool: pg.Pool, workspaceId: string, userId: string, batchId: string): Promise<Claimed> {
  return withWorkspace(
    pool,
    workspaceId,
    async (client) => {
      const admission = await admit(client, { workspaceId, actor: { kind: "person", id: userId }, actionClass: "internal_write" });
      if (admission.decision !== "run") throw new ImportRefusal(403, "not_admitted");
      const claimed = await client.query<{ object: ImportApplyObject; row_count: number; error_count: number }>(
        `update import_batches set status = 'applying', applied_at = now(), expires_at = now() + interval '30 days'
          where id = $1 and status = 'previewed' and expires_at > now()
          returning object, row_count, error_count`,
        [batchId],
      );
      const row = claimed.rows[0];
      if (row) return { object: row.object, rowCount: row.row_count, errorCount: row.error_count };
      const found = await client.query<{ status: string; expired: boolean }>("select status, expires_at <= now() as expired from import_batches where id = $1", [batchId]);
      const batch = found.rows[0];
      if (!batch) throw new ImportRefusal(404, "not_found");
      if (batch.expired && batch.status === "previewed") throw new ImportRefusal(404, "expired");
      throw new ImportRefusal(409, "not_applicable");
    },
    { kind: "person", id: userId },
  );
}

async function readChunk(pool: pg.Pool, workspaceId: string, userId: string, batchId: string, after: number): Promise<StoredRow[]> {
  return withWorkspace(
    pool,
    workspaceId,
    async (client) => {
      const r = await client.query<{ id: string; row_number: number; action: "create" | "update"; matched_record_id: string | null; data: Record<string, string> | null }>(
        `select id, row_number, action, matched_record_id, data from import_rows
          where batch_id = $1 and action in ('create', 'update') and row_number > $2
          order by row_number limit $3`,
        [batchId, after, CHUNK],
      );
      return r.rows.map((x) => ({ rowId: x.id, rowNumber: x.row_number, action: x.action, matchedRecordId: x.matched_record_id, data: x.data ?? {} }));
    },
    { kind: "person", id: userId },
  );
}

const json = (v: unknown): string | null => (v === null || v === undefined ? null : JSON.stringify(v));

async function writeResults(client: pg.PoolClient, results: ImportRowResult[]): Promise<void> {
  await client.query(
    `update import_rows r set
       applied_at = case when t.err is null then now() end,
       result_record_id = t.rid,
       previous_values = t.prev::jsonb,
       written_fields = t.written::jsonb,
       apply_error = t.err
     from unnest($1::uuid[], $2::uuid[], $3::text[], $4::text[], $5::text[]) as t(id, rid, prev, written, err)
     where r.id = t.id`,
    [
      results.map((x) => x.rowId),
      results.map((x) => x.recordId),
      results.map((x) => json(x.previousValues)),
      results.map((x) => json(x.writtenFields)),
      results.map((x) => x.error),
    ],
  );
}

async function applyChunk(pool: pg.Pool, workspaceId: string, userId: string, object: ImportApplyObject, rows: StoredRow[]): Promise<void> {
  await withWorkspace(
    pool,
    workspaceId,
    async (client) => {
      const results = await applyImportRows(client, object, rows, (table, ids) => personEditedFields(client, table, ids));
      await writeResults(client, results);
    },
    { kind: "person", id: userId },
  );
}

async function markFailed(pool: pg.Pool, workspaceId: string, userId: string, rows: StoredRow[]): Promise<void> {
  try {
    await withWorkspace(
      pool,
      workspaceId,
      (client) => client.query("update import_rows set apply_error = 'write_failed' where id = any($1::uuid[])", [rows.map((r) => r.rowId)]),
      { kind: "person", id: userId },
    );
  } catch {
    // counts do not depend on this marker
  }
}

export async function applyBatch(pool: pg.Pool, input: { workspaceId: string; userId: string; batchId: string }): Promise<ApplyResult> {
  const { workspaceId, userId, batchId } = input;
  const batch = await claim(pool, workspaceId, userId, batchId);

  let after = 0;
  for (;;) {
    let rows: StoredRow[];
    try {
      rows = await readChunk(pool, workspaceId, userId, batchId, after);
    } catch {
      break;
    }
    if (rows.length === 0) break;
    after = rows[rows.length - 1]?.rowNumber ?? after;
    try {
      await applyChunk(pool, workspaceId, userId, batch.object, rows);
    } catch {
      await markFailed(pool, workspaceId, userId, rows);
    }
  }

  return withWorkspace(
    pool,
    workspaceId,
    async (client) => {
      const counted = await client.query<{ applied: string; skipped: string }>(
        `select count(*) filter (where applied_at is not null) as applied,
                count(*) filter (where applied_at is not null and action = 'update' and written_fields = '{}'::jsonb) as skipped
           from import_rows where batch_id = $1`,
        [batchId],
      );
      const applied = Number(counted.rows[0]?.applied ?? 0);
      const skipped = Number(counted.rows[0]?.skipped ?? 0);
      const failed = Math.max(0, batch.rowCount - applied - batch.errorCount);
      const status = failed > 0 ? "partial" : "committed";
      await client.query("update import_batches set status = $2 where id = $1", [batchId, status]);
      await recordImportApply(client, workspaceId, { kind: "person", id: userId }, batchId);
      return { id: batchId, status, counts: { applied, skipped, failed } } satisfies ApplyResult;
    },
    { kind: "person", id: userId },
  );
}
