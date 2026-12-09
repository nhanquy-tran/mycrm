import type pg from "pg";
import { COMPANY_COLUMNS, CONTACT_COLUMNS, UUID, companyView, contactView } from "./helpers";
import { DEAL_COLUMNS, dealView } from "./deals";

export type RecordType = "contact" | "company" | "deal";

const SOURCES = {
  contact: { table: "contacts", columns: CONTACT_COLUMNS, view: contactView },
  company: { table: "companies", columns: COMPANY_COLUMNS, view: companyView },
  deal: { table: "deals", columns: DEAL_COLUMNS, view: dealView },
} as const;

/** The record's view on the caller's client (RLS scopes it), or null when absent or the id is not a uuid. */
export async function getRecord(
  client: Pick<pg.PoolClient, "query">,
  type: RecordType,
  id: string,
): Promise<Record<string, unknown> | null> {
  if (!UUID.test(id)) return null;
  const source = SOURCES[type];
  const { rows } = await client.query(`select ${source.columns} from ${source.table} where id = $1`, [id]);
  const row = rows[0] as (Record<string, unknown> & { id: string }) | undefined;
  return row ? { ...source.view(row) } : null;
}

/** True when the note is visible to the caller's workspace. */
export async function hasSource(client: Pick<pg.PoolClient, "query">, type: "note", id: string): Promise<boolean> {
  if (type !== "note" || !UUID.test(id)) return false;
  const { rows } = await client.query("select 1 from notes where id = $1", [id]);
  return rows.length > 0;
}
