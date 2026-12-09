import type pg from "pg";

export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

/** True when the member's active Google connection in the caller's workspace holds the scope. Reads no token. */
export async function connectionHasScope(client: Pick<pg.PoolClient, "query">, userId: string, scope: string): Promise<boolean> {
  const r = await client.query<{ ok: boolean }>(
    "select public.mailbox_has_scope(nullif(current_setting('app.workspace_id', true), '')::uuid, $1, $2) as ok",
    [userId, scope],
  );
  return r.rows[0]?.ok === true;
}
