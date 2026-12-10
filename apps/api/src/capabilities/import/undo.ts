import type pg from "pg";
import { recordImportUndo } from "../audit";
import { admit } from "../decisions";
import { recordsWithCustomValues } from "../customisation";
import { personEditedFields, recordsWithEvidence } from "../evidence";
import { dealsWithTranscripts } from "../meetings";
import { recordsWithFacts } from "../memory";
import { undoCreatedCompanies, undoImportRows, type ImportApplyObject, type KeptReason, type UndoChecks, type UndoRowInput, type UndoRowResult } from "../records";
import { withWorkspace } from "../workspaces";
import { ImportRefusal } from "./preview";

export type UndoneEntry = { rowNumber: number; recordId: string; outcome: "deleted" | "restored" | "record_missing" };
export type KeptEntry = { rowNumber: number; recordId: string; reason: KeptReason; fields?: string[] };
export type UndoResult = {
  id: string;
  status: "undone";
  counts: { deleted: number; restored: number; kept: number; missing: number };
  undone: UndoneEntry[];
  kept: KeptEntry[];
};

const PAGE = 500;
const MAX_ENTRIES = 20_000;

type StoredRow = {
  id: string;
  row_number: number;
  action: "create" | "update";
  result_record_id: string | null;
  previous_values: Record<string, string | null> | null;
  written_fields: Record<string, string> | null;
};

async function claim(client: pg.PoolClient, batchId: string): Promise<ImportApplyObject> {
  const claimed = await client.query<{ object: ImportApplyObject }>(
    `update import_batches set status = 'undone', undone_at = now()
      where id = $1 and status in ('committed', 'partial') and applied_at > now() - interval '7 days'
      returning object`,
    [batchId],
  );
  const row = claimed.rows[0];
  if (row) return row.object;
  const found = await client.query<{ status: string }>("select status from import_batches where id = $1", [batchId]);
  const batch = found.rows[0];
  if (!batch) throw new ImportRefusal(404, "not_found");
  if (batch.status === "undone") throw new ImportRefusal(409, "already_undone");
  if (batch.status === "committed" || batch.status === "partial") throw new ImportRefusal(409, "undo_expired");
  throw new ImportRefusal(409, "not_applicable");
}

async function storeOutcomes(client: pg.PoolClient, results: UndoRowResult[]): Promise<void> {
  await client.query(
    `update import_rows r set undo_outcome = t.outcome, previous_values = null, written_fields = null
       from unnest($1::uuid[], $2::text[]) as t(id, outcome)
      where r.id = t.id`,
    [results.map((x) => x.rowId), results.map((x) => x.outcome)],
  );
}

export async function undoBatch(pool: pg.Pool, input: { workspaceId: string; userId: string; batchId: string }): Promise<UndoResult> {
  const { workspaceId, userId, batchId } = input;
  const actor = { kind: "person", id: userId } as const;
  return withWorkspace(
    pool,
    workspaceId,
    async (client) => {
      await client.query("set local lock_timeout = '5s'");
      await client.query("set local statement_timeout = '30s'");
      const admission = await admit(client, { workspaceId, actor, actionClass: "internal_write" });
      if (admission.decision !== "run") throw new ImportRefusal(403, "not_admitted");
      const object = await claim(client, batchId);

      const checks: UndoChecks = {
        personEdited: (table, ids) => personEditedFields(client, table, ids),
        withEvidence: (table, ids) => recordsWithEvidence(client, table, ids),
        withFacts: (type, ids) => recordsWithFacts(client, type, ids),
        dealsWithTranscripts: (ids) => dealsWithTranscripts(client, ids),
        withCustomValues: (ids) => recordsWithCustomValues(client, ids),
      };

      const undone: UndoneEntry[] = [];
      const kept: KeptEntry[] = [];
      const counts = { deleted: 0, restored: 0, kept: 0, missing: 0 };
      const companies = new Map<string, number>();

      let after = 0;
      for (;;) {
        const page = await client.query<StoredRow>(
          `select id, row_number, action, result_record_id, previous_values, written_fields from import_rows
            where batch_id = $1 and applied_at is not null and action in ('create', 'update') and row_number > $2
            order by row_number limit $3`,
          [batchId, after, PAGE],
        );
        if (page.rows.length === 0) break;
        after = page.rows[page.rows.length - 1]?.row_number ?? after;
        const rows: UndoRowInput[] = [];
        for (const r of page.rows) {
          const created = r.written_fields?.created_company;
          if (created && !companies.has(created)) companies.set(created, r.row_number);
          if (r.result_record_id) {
            rows.push({ rowId: r.id, rowNumber: r.row_number, action: r.action, recordId: r.result_record_id, previousValues: r.previous_values, writtenFields: r.written_fields });
          }
        }
        const results = await undoImportRows(client, object, rows, checks);
        await storeOutcomes(client, results);
        for (const x of results) {
          if (x.outcome === "kept") {
            counts.kept++;
            kept.push({ rowNumber: x.rowNumber, recordId: x.recordId, reason: x.reason ?? "linked", ...(x.fields ? { fields: x.fields } : {}) });
          } else {
            if (x.outcome === "deleted") counts.deleted++;
            else if (x.outcome === "restored") counts.restored++;
            else counts.missing++;
            undone.push({ rowNumber: x.rowNumber, recordId: x.recordId, outcome: x.outcome });
          }
        }
      }

      const staying = await undoCreatedCompanies(client, [...companies.keys()], checks);
      for (const c of staying) kept.push({ rowNumber: companies.get(c.recordId) ?? 0, recordId: c.recordId, reason: c.reason });

      await recordImportUndo(client, workspaceId, actor, batchId);
      return { id: batchId, status: "undone", counts, undone: undone.slice(0, MAX_ENTRIES), kept: kept.slice(0, MAX_ENTRIES) } satisfies UndoResult;
    },
    actor,
  );
}
