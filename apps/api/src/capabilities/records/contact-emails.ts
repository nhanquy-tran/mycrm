import type pg from "pg";

/** The subset of the given addresses (trimmed, lower-cased) that match a contact in the caller's workspace. */
export async function existingContactEmails(client: Pick<pg.PoolClient, "query">, emails: string[]): Promise<string[]> {
  const r = await client.query<{ e: string }>(
    "select distinct lower(btrim(email)) as e from contacts where lower(btrim(email)) = any($1::text[])",
    [emails.map((e) => e.trim().toLowerCase())],
  );
  return r.rows.map((x) => x.e);
}
