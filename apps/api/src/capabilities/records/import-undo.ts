import type pg from "pg";
import { RULES, type ImportApplyObject, type PersonEditedFn } from "./import-rows";

export type UndoRowInput = {
  rowId: string;
  rowNumber: number;
  action: "create" | "update";
  recordId: string;
  previousValues: Record<string, string | null> | null;
  writtenFields: Record<string, string> | null;
};

export type UndoOutcome = "deleted" | "restored" | "kept" | "record_missing";
export type KeptReason = "edited" | "linked" | "changed";

export type UndoRowResult = {
  rowId: string;
  rowNumber: number;
  recordId: string;
  outcome: UndoOutcome;
  reason?: KeptReason;
  fields?: string[];
};

/** Read-only checks owned by other capabilities; each answers which of the given ids have such data. */
export type UndoChecks = {
  personEdited: PersonEditedFn;
  withEvidence: (recordTable: string, ids: string[]) => Promise<Set<string>>;
  withFacts: (subjectType: string, ids: string[]) => Promise<Set<string>>;
  dealsWithTranscripts: (ids: string[]) => Promise<Set<string>>;
  withCustomValues: (ids: string[]) => Promise<Set<string>>;
};

type Tx = Pick<pg.PoolClient, "query">;
type UndoObject = ImportApplyObject;

const text = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

async function lockExisting(client: Tx, table: UndoObject, ids: string[]): Promise<Map<string, Record<string, unknown>>> {
  const r = await client.query<Record<string, unknown> & { id: string }>(`select * from ${table} where id = any($1::uuid[]) order by id for update`, [ids]);
  return new Map(r.rows.map((x) => [x.id, x]));
}

async function referenced(client: Tx, sql: string, ids: string[]): Promise<string[]> {
  const r = await client.query<{ id: string }>(sql, [ids]);
  return r.rows.map((x) => x.id);
}

// ids of the given records that something else (a person's work or derived data) still points at
async function linkedIds(client: Tx, table: UndoObject, ids: string[], checks: UndoChecks): Promise<Set<string>> {
  const linked = new Set<string>();
  const add = (found: Iterable<string>) => {
    for (const id of found) linked.add(id);
  };
  const links: Record<UndoObject, string[]> = {
    contacts: ["notes.contact_id", "tasks.contact_id", "deals.contact_id"],
    companies: ["notes.company_id", "tasks.company_id", "deals.company_id", "contacts.company_id"],
    deals: ["notes.deal_id", "tasks.deal_id", "stage_checks.deal_id"],
  };
  for (const link of links[table]) {
    const [t, column] = link.split(".") as [string, string];
    add(await referenced(client, `select distinct ${column} as id from ${t} where ${column} = any($1::uuid[])`, ids));
  }
  add(await checks.withEvidence(table, ids));
  add(await checks.withFacts(table, ids));
  add(await checks.withCustomValues(ids));
  if (table === "deals") add(await checks.dealsWithTranscripts(ids));
  return linked;
}

async function deleteRecords(client: Tx, table: UndoObject, ids: string[]): Promise<void> {
  if (ids.length > 0) await client.query(`delete from ${table} where id = any($1::uuid[])`, [ids]);
}

async function restoreRow(client: Tx, table: UndoObject, row: UndoRowInput, current: Record<string, unknown>, edited: Set<string>): Promise<UndoRowResult> {
  const viewOf = new Map(Object.values(RULES[table]).map((r) => [r.column, r.view]));
  const previous = row.previousValues ?? {};
  const restore: string[] = [];
  const keptFields: string[] = [];
  let anyEdited = false;
  for (const [column, written] of Object.entries(row.writtenFields ?? {})) {
    if (column === "created_company") continue;
    const view = viewOf.get(column);
    if (view && edited.has(view)) {
      keptFields.push(column);
      anyEdited = true;
    } else if (text(current[column]) !== written) keptFields.push(column);
    else restore.push(column);
  }
  if (restore.length > 0) {
    await client.query(`update ${table} set ${restore.map((c, i) => `${c} = $${i + 2}`).join(", ")}, updated_at = now() where id = $1`, [
      row.recordId,
      ...restore.map((c) => previous[c] ?? null),
    ]);
  }
  const base = { rowId: row.rowId, rowNumber: row.rowNumber, recordId: row.recordId };
  if (keptFields.length === 0) return { ...base, outcome: "restored" };
  return { ...base, outcome: "kept", reason: anyEdited ? "edited" : "changed", fields: keptFields };
}

/**
 * Undoes one page of applied import rows inside the caller's transaction: locks the records, then (after the lock)
 * deletes a created record nobody edited or linked and restores changed fields unless changed since. Any failing
 * check propagates so nothing is deleted on a doubt.
 */
export async function undoImportRows(client: Tx, table: UndoObject, rows: UndoRowInput[], checks: UndoChecks): Promise<UndoRowResult[]> {
  if (rows.length === 0) return [];
  const locked = await lockExisting(client, table, rows.map((r) => r.recordId));
  const created = rows.filter((r) => r.action === "create" && locked.has(r.recordId));
  const createdIds = created.map((r) => r.recordId);
  const edited = await checks.personEdited(table, rows.filter((r) => locked.has(r.recordId)).map((r) => r.recordId));
  const linked = await linkedIds(client, table, createdIds, checks);

  const results: UndoRowResult[] = [];
  const toDelete: string[] = [];
  for (const row of rows) {
    const base = { rowId: row.rowId, rowNumber: row.rowNumber, recordId: row.recordId };
    const current = locked.get(row.recordId);
    if (!current) {
      results.push({ ...base, outcome: "record_missing" });
    } else if (row.action === "create") {
      if ((edited.get(row.recordId)?.size ?? 0) > 0) results.push({ ...base, outcome: "kept", reason: "edited" });
      else if (linked.has(row.recordId)) results.push({ ...base, outcome: "kept", reason: "linked" });
      else {
        toDelete.push(row.recordId);
        results.push({ ...base, outcome: "deleted" });
      }
    } else {
      results.push(await restoreRow(client, table, row, current, edited.get(row.recordId) ?? new Set()));
    }
  }
  await deleteRecords(client, table, toDelete);
  return results;
}

export type CompanyKept = { recordId: string; reason: "edited" | "linked" };

/** Deletes companies a batch created that nobody edited or uses; returns the ones that stay. Call after the rows are undone. */
export async function undoCreatedCompanies(client: Tx, companyIds: string[], checks: UndoChecks): Promise<CompanyKept[]> {
  if (companyIds.length === 0) return [];
  const locked = await lockExisting(client, "companies", companyIds);
  const present = [...locked.keys()];
  const edited = await checks.personEdited("companies", present);
  const linked = await linkedIds(client, "companies", present, checks);
  const kept: CompanyKept[] = [];
  const toDelete: string[] = [];
  for (const id of present) {
    if ((edited.get(id)?.size ?? 0) > 0) kept.push({ recordId: id, reason: "edited" });
    else if (linked.has(id)) kept.push({ recordId: id, reason: "linked" });
    else toDelete.push(id);
  }
  await deleteRecords(client, "companies", toDelete);
  return kept;
}
