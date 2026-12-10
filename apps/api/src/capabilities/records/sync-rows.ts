import type pg from "pg";
import type { ImportApplyObject, PersonEditedFn } from "./import-rows";

type Tx = Pick<pg.PoolClient, "query">;
export type SyncValues = Record<string, string | null | undefined>;
export type SyncItemInput = { key: string; recordId: string | null; values: SyncValues };
export type SyncError = "invalid_record" | "record_missing" | "data_rejected";
export type SyncItemResult = { key: string; recordId: string | null; created: boolean; error: SyncError | null };
export type SyncHooks = {
  personEdited: PersonEditedFn;
  // picks the one match to link a new HubSpot id to, or null to create a record
  choose: (matches: string[]) => Promise<string | null>;
  // runs in the item's savepoint, so a record never exists without its link
  link: (key: string, recordId: string) => Promise<void>;
};

const VIEW: Record<string, string> = { first_name: "firstName", last_name: "lastName", company_id: "companyId" };
const FIELDS: Record<ImportApplyObject, string[]> = {
  contacts: ["first_name", "last_name", "email", "phone", "title"],
  companies: ["name", "domain"],
  deals: ["name", "amount"],
};
const NAME_CAP = 200;
const TEXT_CAP = 500;
const MAX_AMOUNT = 999999999999.99;

function normalise(object: ImportApplyObject, values: SyncValues): Record<string, string> {
  const out: Record<string, string> = {};
  for (const field of FIELDS[object]) {
    const raw = values[field];
    if (typeof raw !== "string") continue;
    const text = raw.trim();
    if (text === "") continue;
    if (field === "amount") {
      const n = Number(text);
      if (Number.isFinite(n) && n >= 0 && n <= MAX_AMOUNT) out.amount = n.toFixed(2);
      continue;
    }
    out[field] = text.slice(0, field === "name" || field === "first_name" || field === "last_name" ? NAME_CAP : TEXT_CAP);
  }
  return out;
}

export async function findSyncMatches(client: Tx, object: ImportApplyObject, values: SyncValues): Promise<string[]> {
  const v = normalise(object, values);
  if (object === "contacts" && v.email) {
    const r = await client.query<{ id: string }>("select id from contacts where lower(btrim(email)) = lower($1) order by created_at, id limit 2", [v.email]);
    return r.rows.map((x) => x.id);
  }
  if (object === "companies" && v.name) {
    const r = await client.query<{ id: string }>("select id from companies where lower(name) = lower($1) limit 2", [v.name]);
    return r.rows.map((x) => x.id);
  }
  return [];
}

class Refusal extends Error {
  constructor(readonly code: SyncError) {
    super(code);
  }
}

async function create(client: Tx, object: ImportApplyObject, v: Record<string, string>): Promise<string> {
  const values = { ...v };
  if (object === "contacts" && !values.first_name) {
    if (values.last_name) {
      values.first_name = values.last_name;
      delete values.last_name;
    } else if (values.email) values.first_name = values.email;
    else throw new Refusal("invalid_record");
  }
  if (object !== "contacts" && !values.name) throw new Refusal("invalid_record");
  const columns = Object.keys(values);
  const r = await client.query<{ id: string }>(
    `insert into ${object} (workspace_id, ${columns.join(", ")})
     values (nullif(current_setting('app.workspace_id', true), '')::uuid${columns.map((_, i) => `, $${i + 1}`).join("")}) returning id`,
    columns.map((c) => values[c]),
  );
  return String(r.rows[0]?.id);
}

async function update(client: Tx, object: ImportApplyObject, id: string, v: Record<string, string>, personEdited: PersonEditedFn): Promise<void> {
  const locked = await client.query<Record<string, unknown>>(`select * from ${object} where id = $1 for update`, [id]);
  const current = locked.rows[0];
  if (!current) throw new Refusal("record_missing");
  const edited = (await personEdited(object, [id])).get(id) ?? new Set<string>();
  const changed = Object.keys(v).filter((c) => !edited.has(VIEW[c] ?? c) && String(current[c] ?? "") !== v[c]);
  if (changed.length === 0) return;
  await client.query(`update ${object} set ${changed.map((c, i) => `${c} = $${i + 2}`).join(", ")}, updated_at = now() where id = $1`, [id, ...changed.map((c) => v[c])]);
}

/**
 * Writes one page of HubSpot items inside the caller's transaction, one savepoint per item. An item that cannot be written
 * for a reason that will not change (invalid, data exception, constraint) is reported with a code; any other error propagates
 * so the caller rolls the page back. Writes no evidence and no person edits; a field a person edited is never overwritten.
 */
export async function upsertSyncedRecords(client: Tx, object: ImportApplyObject, items: SyncItemInput[], hooks: SyncHooks): Promise<SyncItemResult[]> {
  const results: SyncItemResult[] = [];
  for (const [i, item] of items.entries()) {
    const savepoint = `sync_item_${i}`;
    await client.query(`savepoint ${savepoint}`);
    try {
      const v = normalise(object, item.values);
      let id = item.recordId;
      let created = false;
      if (id) await update(client, object, id, v, hooks.personEdited);
      else {
        id = await hooks.choose(await findSyncMatches(client, object, item.values));
        if (id) await update(client, object, id, v, hooks.personEdited);
        else {
          id = await create(client, object, v);
          created = true;
        }
        await hooks.link(item.key, id);
      }
      await client.query(`release savepoint ${savepoint}`);
      results.push({ key: item.key, recordId: id, created, error: null });
    } catch (e) {
      const state = (e as { code?: unknown }).code;
      const deterministic = e instanceof Refusal || (typeof state === "string" && (state.startsWith("22") || state.startsWith("23")));
      if (!deterministic) throw e;
      await client.query(`rollback to savepoint ${savepoint}`);
      results.push({ key: item.key, recordId: null, created: false, error: e instanceof Refusal ? e.code : "data_rejected" });
    }
  }
  return results;
}
