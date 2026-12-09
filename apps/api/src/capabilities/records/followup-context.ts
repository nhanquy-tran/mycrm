import type pg from "pg";

export type DealFollowUpContext = {
  dealName: string;
  stageName: string | null;
  contactFirstName: string | null;
  contactEmail: string | null;
  notes: { body: string; createdAt: string }[];
};

const MAX_NOTES = 5;

export async function getDealFollowUpContext(client: pg.PoolClient, dealId: string): Promise<DealFollowUpContext | null> {
  const deal = await client.query<{ name: string; stage_name: string | null; first_name: string | null; email: string | null }>(
    `select d.name, s.name as stage_name, nullif(btrim(c.first_name), '') as first_name, nullif(lower(btrim(c.email)), '') as email
       from deals d
       left join pipeline_stages s on s.id = d.stage_id and s.workspace_id = d.workspace_id
       left join contacts c on c.id = d.contact_id and c.workspace_id = d.workspace_id
      where d.id = $1`,
    [dealId],
  );
  const row = deal.rows[0];
  if (!row) return null;
  const notes = await client.query<{ body: string; created_at: Date }>(
    "select body, created_at from notes where deal_id = $1 order by created_at desc, id desc limit $2",
    [dealId, MAX_NOTES],
  );
  return {
    dealName: row.name,
    stageName: row.stage_name,
    contactFirstName: row.first_name,
    contactEmail: row.email,
    notes: notes.rows.map((n) => ({ body: n.body, createdAt: n.created_at.toISOString() })),
  };
}
