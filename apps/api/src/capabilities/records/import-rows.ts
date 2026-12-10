import type pg from "pg";
import { existingContactEmails } from "./contact-emails";

export type ImportRowInput = {
  rowId: string;
  action: "create" | "update";
  matchedRecordId: string | null;
  data: Record<string, string>;
};

export type ImportRowResult = {
  rowId: string;
  recordId: string | null;
  previousValues: Record<string, string | null> | null;
  writtenFields: Record<string, string> | null;
  error: "record_missing" | "email_taken" | null;
};

export type PersonEditedFn = (recordTable: string, recordIds: string[]) => Promise<Map<string, Set<string>>>;
export type ImportApplyObject = "contacts" | "companies" | "deals";

type FieldRule = { column: string; view: string; resolve?: "company" | "stage" };

// import field -> column, and the view name person_edits uses for it
export const RULES: Record<ImportApplyObject, Record<string, FieldRule>> = {
  contacts: {
    first_name: { column: "first_name", view: "firstName" },
    last_name: { column: "last_name", view: "lastName" },
    email: { column: "email", view: "email" },
    phone: { column: "phone", view: "phone" },
    title: { column: "title", view: "title" },
    company_name: { column: "company_id", view: "companyId", resolve: "company" },
  },
  companies: {
    name: { column: "name", view: "name" },
    domain: { column: "domain", view: "domain" },
  },
  deals: {
    name: { column: "name", view: "name" },
    amount: { column: "amount", view: "amount" },
    stage_name: { column: "stage_id", view: "stageId", resolve: "stage" },
    company_name: { column: "company_id", view: "companyId", resolve: "company" },
  },
};

class RowRefusal extends Error {
  constructor(readonly code: "record_missing" | "email_taken") {
    super(code);
  }
}

type Tx = Pick<pg.PoolClient, "query">;

async function resolveCompany(client: Tx, name: string): Promise<{ id: string; created: boolean }> {
  const find = async () => (await client.query<{ id: string }>("select id from companies where lower(name) = lower($1)", [name])).rows[0]?.id;
  const found = await find();
  if (found) return { id: found, created: false };
  const inserted = await client.query<{ id: string }>(
    "insert into companies (workspace_id, name) values (nullif(current_setting('app.workspace_id', true), '')::uuid, $1) on conflict (workspace_id, lower(name)) do nothing returning id",
    [name],
  );
  const mine = inserted.rows[0]?.id;
  if (mine) return { id: mine, created: true };
  return { id: String(await find()), created: false };
}

async function resolveStage(client: Tx, name: string): Promise<string | null> {
  const named = await client.query<{ id: string }>("select id from pipeline_stages where lower(name) = lower($1)", [name]);
  if (named.rows[0]) return named.rows[0].id;
  const first = await client.query<{ id: string }>("select id from pipeline_stages order by position, created_at, id limit 1");
  return first.rows[0]?.id ?? null;
}

async function resolveValues(
  client: Tx,
  object: ImportApplyObject,
  data: Record<string, string>,
  skipView: (view: string) => boolean,
): Promise<{ values: Record<string, string | null>; createdCompany: string | null }> {
  const values: Record<string, string | null> = {};
  let createdCompany: string | null = null;
  for (const [field, rule] of Object.entries(RULES[object])) {
    const raw = data[field];
    if (raw === undefined || raw === "" || skipView(rule.view)) continue;
    if (rule.resolve === "company") {
      const company = await resolveCompany(client, raw);
      if (company.created) createdCompany = company.id;
      values[rule.column] = company.id;
    } else if (rule.resolve === "stage") {
      const stage = await resolveStage(client, raw);
      if (stage) values[rule.column] = stage;
    } else values[rule.column] = raw;
  }
  return { values, createdCompany };
}

async function checkEmail(client: Tx, object: ImportApplyObject, email: string | null | undefined): Promise<void> {
  if (object !== "contacts" || !email) return;
  if ((await existingContactEmails(client, [email])).length > 0) throw new RowRefusal("email_taken");
}

async function createRow(client: Tx, object: ImportApplyObject, row: ImportRowInput): Promise<ImportRowResult> {
  const { values, createdCompany } = await resolveValues(client, object, row.data, () => false);
  await checkEmail(client, object, values.email);
  const columns = Object.keys(values);
  const inserted = await client.query<{ id: string }>(
    `insert into ${object} (workspace_id, ${columns.join(", ")})
     values (nullif(current_setting('app.workspace_id', true), '')::uuid${columns.map((_, i) => `, $${i + 1}`).join("")}) returning id`,
    columns.map((c) => values[c]),
  );
  const written: Record<string, string> = {};
  for (const [c, v] of Object.entries(values)) if (v !== null) written[c] = v;
  if (createdCompany) written.created_company = createdCompany;
  return { rowId: row.rowId, recordId: String(inserted.rows[0]?.id), previousValues: null, writtenFields: written, error: null };
}

async function updateRow(client: Tx, object: ImportApplyObject, row: ImportRowInput, edited: PersonEditedFn): Promise<ImportRowResult> {
  const id = row.matchedRecordId;
  if (!id) throw new RowRefusal("record_missing");
  const locked = await client.query<Record<string, unknown>>(`select * from ${object} where id = $1 for update`, [id]);
  const current = locked.rows[0];
  if (!current) throw new RowRefusal("record_missing");
  const people = (await edited(object, [id])).get(id) ?? new Set<string>();

  const { values, createdCompany } = await resolveValues(client, object, row.data, (view) => people.has(view));
  const text = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
  const previous: Record<string, string | null> = {};
  const written: Record<string, string> = {};
  for (const [column, value] of Object.entries(values)) {
    if (value === null || text(current[column]) === value) continue;
    previous[column] = text(current[column]);
    written[column] = value;
  }
  if (written.email) await checkEmail(client, object, written.email);
  const columns = Object.keys(written);
  if (columns.length > 0) {
    await client.query(`update ${object} set ${columns.map((c, i) => `${c} = $${i + 2}`).join(", ")}, updated_at = now() where id = $1`, [
      id,
      ...columns.map((c) => written[c]),
    ]);
  }
  if (createdCompany && written.company_id === createdCompany) written.created_company = createdCompany;
  return { rowId: row.rowId, recordId: id, previousValues: columns.length > 0 ? previous : {}, writtenFields: written, error: null };
}

/**
 * Creates or updates the records of one import chunk inside the caller's transaction. Each row runs under a savepoint:
 * a row that cannot apply is reported with a code and the rest continue; any other error propagates. Writes neither
 * AI evidence nor person edits; a field a person edited is never overwritten.
 */
export async function applyImportRows(
  client: Tx,
  object: ImportApplyObject,
  rows: ImportRowInput[],
  personEdited: PersonEditedFn,
): Promise<ImportRowResult[]> {
  const results: ImportRowResult[] = [];
  for (const [i, row] of rows.entries()) {
    const savepoint = `import_row_${i}`;
    await client.query(`savepoint ${savepoint}`);
    try {
      results.push(row.action === "create" ? await createRow(client, object, row) : await updateRow(client, object, row, personEdited));
      await client.query(`release savepoint ${savepoint}`);
    } catch (e) {
      if (!(e instanceof RowRefusal)) throw e;
      await client.query(`rollback to savepoint ${savepoint}`);
      results.push({ rowId: row.rowId, recordId: null, previousValues: null, writtenFields: null, error: e.code });
    }
  }
  return results;
}
