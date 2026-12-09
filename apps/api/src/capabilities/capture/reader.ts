import type pg from "pg";

export type CaptureItem = {
  id: string;
  sourceId: string;
  sender: string;
  subject: string | null;
  snippet: string | null;
  status: "held" | "released";
  receivedAt: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RecentBusinessItem = { sourceId: string; sender: string; subject: string | null; snippet: string | null };

/** Released, resolved business mail from the last 7 days, newest first. */
export async function listRecentBusinessItems(client: Pick<pg.PoolClient, "query">, limit: number): Promise<RecentBusinessItem[]> {
  const r = await client.query<{ source_id: string; sender: string; subject: string | null; snippet: string | null }>(
    `select source_id, sender, subject, snippet from capture_items
      where status = 'released' and kind = 'business' and resolve_state = 'resolved'
        and released_at > now() - interval '7 days'
      order by released_at desc, id desc
      limit $1`,
    [Math.min(Math.max(Math.trunc(limit), 1), 50)],
  );
  return r.rows.map((x) => ({ sourceId: x.source_id, sender: x.sender, subject: x.subject, snippet: x.snippet }));
}

export function captureReader(client: pg.PoolClient) {
  return {
    // null when the id is unknown or belongs to another workspace (RLS)
    async getItem(id: string): Promise<CaptureItem | null> {
      if (!UUID.test(id)) return null;
      const r = await client.query<{ id: string; source_id: string; sender: string; subject: string | null; snippet: string | null; status: "held" | "released"; received_at: Date }>(
        "select id, source_id, sender, subject, snippet, status, received_at from capture_items where id = $1",
        [id],
      );
      const row = r.rows[0];
      return row
        ? { id: row.id, sourceId: row.source_id, sender: row.sender, subject: row.subject, snippet: row.snippet, status: row.status, receivedAt: row.received_at.toISOString() }
        : null;
    },
  };
}
