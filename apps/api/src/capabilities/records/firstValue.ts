import type pg from "pg";
import type { FirstValueContactView, FirstValueDealView } from "@mycrm/shared";

const LIMIT = 10;
const ACTIVE_DAYS = 90;

type DealRow = {
  id: string;
  name: string;
  stage_name: string | null;
  company_name: string | null;
  amount: string | null;
  updated_at: Date;
};
type ContactRow = {
  id: string;
  first_name: string;
  last_name: string | null;
  email: string | null;
  company_name: string | null;
  deal_count: string;
};

export async function listFirstValue(
  client: Pick<pg.PoolClient, "query">,
): Promise<{ deals: FirstValueDealView[]; contacts: FirstValueContactView[] }> {
  const deals = await client.query<DealRow>(
    `select d.id, d.name, s.name as stage_name, co.name as company_name, d.amount::text as amount, d.updated_at
       from deals d
       left join pipeline_stages s on s.id = d.stage_id and s.workspace_id = d.workspace_id
       left join companies co on co.id = d.company_id and co.workspace_id = d.workspace_id
      where d.updated_at > now() - make_interval(days => $2::int)
      order by d.updated_at desc, d.id
      limit $1`,
    [LIMIT, ACTIVE_DAYS],
  );
  const contacts = await client.query<ContactRow>(
    `select c.id, c.first_name, c.last_name, c.email, co.name as company_name,
            (select count(*) from deals d
              where d.contact_id = c.id and d.workspace_id = c.workspace_id
                and d.updated_at > now() - make_interval(days => $2::int)) as deal_count
       from contacts c
       left join companies co on co.id = c.company_id and co.workspace_id = c.workspace_id
      order by deal_count desc, c.created_at desc, c.id
      limit $1`,
    [LIMIT, ACTIVE_DAYS],
  );
  return {
    deals: deals.rows.map((r) => ({
      id: r.id,
      name: r.name,
      stageName: r.stage_name,
      companyName: r.company_name,
      amount: r.amount,
      updatedAt: r.updated_at.toISOString(),
    })),
    contacts: contacts.rows.map((r) => ({
      id: r.id,
      fullName: r.last_name && r.last_name.trim() !== "" ? `${r.first_name} ${r.last_name}` : r.first_name,
      email: r.email,
      companyName: r.company_name,
      dealCount: Number(r.deal_count),
    })),
  };
}
