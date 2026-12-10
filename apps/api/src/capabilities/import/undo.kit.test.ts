import { applyPath, seedBatch, type SeedRow } from "./apply.kit.test";
import type { ImportDb, Member } from "./import.kit.test";

export type KeptEntry = { rowNumber: number; recordId: string; reason: "edited" | "linked" | "changed"; fields?: string[] };
export type UndoneEntry = { rowNumber: number; recordId: string; outcome: string };
export type UndoAnswer = {
  id: string;
  status: string;
  counts: { deleted: number; restored: number; kept: number; missing: number };
  undone: UndoneEntry[];
  kept: KeptEntry[];
};

export const undoPath = (id: string) => `/import/batches/${id}/undo`;

// an applied batch: seeded as previewed, then applied through the route by `by`
export async function appliedBatch(kit: ImportDb, ws: string, user: string, by: Member, object: "contacts" | "deals", rows: SeedRow[]): Promise<string> {
  const batch = await seedBatch(kit, ws, user, object, rows);
  const res = await kit.request(by.cookie, "POST", applyPath(batch));
  if (res.status !== 200) throw new Error(`apply answered ${res.status}`);
  return batch;
}

export type UndoRowState = {
  row_number: number;
  undo_outcome: string | null;
  previous_values: unknown;
  written_fields: unknown;
  result_record_id: string | null;
};

export async function undoRowStates(kit: ImportDb, batch: string): Promise<UndoRowState[]> {
  const r = await kit.pool().query<UndoRowState>(
    "select row_number, undo_outcome, previous_values, written_fields, result_record_id from import_rows where batch_id = $1 order by row_number",
    [batch],
  );
  return r.rows;
}

export const contactIdByEmail = async (kit: ImportDb, ws: string, email: string): Promise<string> =>
  String((await kit.pool().query("select id from contacts where workspace_id = $1 and email = $2", [ws, email])).rows[0]?.id);
