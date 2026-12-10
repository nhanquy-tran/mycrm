import type pg from "pg";

export type MatchObject = "contacts" | "companies" | "deals";
export type MatchInput = { row: number; fields: Record<string, string> };

const key = (value: string | undefined): string | null => {
  const k = value?.trim().toLowerCase();
  return k ? k : null;
};

async function firstIdByKey(client: pg.PoolClient, sql: string, keys: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (keys.length === 0) return found;
  const r = await client.query<{ k: string; id: string }>(sql, [keys]);
  for (const { k, id } of r.rows) if (!found.has(k)) found.set(k, id);
  return found;
}

// read-only: the id of the oldest existing record each row would update, by row number
export async function matchExisting(client: pg.PoolClient, object: MatchObject, rows: MatchInput[]): Promise<Map<number, string>> {
  const matches = new Map<number, string>();

  if (object === "contacts" || object === "companies") {
    const [field, sql] =
      object === "contacts"
        ? ["email", "select lower(btrim(email)) as k, id from contacts where lower(btrim(email)) = any($1) order by created_at, id"]
        : ["domain", "select lower(btrim(domain)) as k, id from companies where lower(btrim(domain)) = any($1) order by created_at, id"];
    const keys = rows.map((r) => key(r.fields[field]));
    const found = await firstIdByKey(client, sql, [...new Set(keys.filter((k): k is string => k !== null))]);
    rows.forEach((r, i) => {
      const k = keys[i];
      const id = k ? found.get(k) : undefined;
      if (id) matches.set(r.row, id);
    });
    return matches;
  }

  const companyNames = [...new Set(rows.map((r) => key(r.fields.company_name)).filter((k): k is string => k !== null))];
  const companies = await firstIdByKey(
    client,
    "select lower(name) as k, id from companies where lower(name) = any($1) order by created_at, id",
    companyNames,
  );
  const dealNames = [...new Set(rows.map((r) => key(r.fields.name)).filter((k): k is string => k !== null))];
  const deals = new Map<string, string>();
  if (dealNames.length > 0) {
    const r = await client.query<{ k: string; company_id: string | null; id: string }>(
      "select lower(name) as k, company_id, id from deals where lower(name) = any($1) order by created_at, id",
      [dealNames],
    );
    for (const d of r.rows) {
      const composite = `${d.k}\u0000${d.company_id ?? ""}`;
      if (!deals.has(composite)) deals.set(composite, d.id);
    }
  }
  for (const r of rows) {
    const name = key(r.fields.name);
    if (!name) continue;
    const companyName = key(r.fields.company_name);
    // a company name that finds no company is a create, not a match with a deal that has no company
    const companyId = companyName ? (companies.get(companyName) ?? undefined) : null;
    if (companyId === undefined) continue;
    const id = deals.get(`${name}\u0000${companyId ?? ""}`);
    if (id) matches.set(r.row, id);
  }
  return matches;
}
