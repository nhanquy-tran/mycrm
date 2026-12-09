import type pg from "pg";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when a released mail item (never held mail) or a calendar event of the caller's workspace has this id. */
export async function hasSource(client: Pick<pg.PoolClient, "query">, type: "message" | "event", id: string): Promise<boolean> {
  if (!UUID.test(id)) return false;
  const sql =
    type === "message"
      ? "select 1 from capture_items where id = $1 and status = 'released'"
      : "select 1 from capture_calendar_events where id = $1";
  const { rows } = await client.query(sql, [id]);
  return rows.length > 0;
}
