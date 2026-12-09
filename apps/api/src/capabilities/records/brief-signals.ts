import type pg from "pg";
import type { BriefTaskView } from "@mycrm/shared";

export type BriefDealSignal = {
  id: string;
  name: string;
  stageName: string | null;
  companyName: string | null;
  amount: string | null;
  contactEmail: string | null;
  createdAt: string;
  updatedAt: string;
  lastNoteAt: string | null;
  lastCompletedTaskAt: string | null;
  overdueTaskCount: number;
};
export type BriefSignals = { deals: BriefDealSignal[]; truncated: boolean; tasks: BriefTaskView[] };

const MAX_CANDIDATES = 200;
const MAX_TASKS = 50;
const NO_ACTIVITY_DAYS = 14;
const STAGE_STALE_DAYS = 21;

type DealRow = {
  id: string;
  name: string;
  stage_name: string | null;
  company_name: string | null;
  amount: string | null;
  contact_email: string | null;
  created_at: Date;
  updated_at: Date;
  last_note_at: Date | null;
  last_done_at: Date | null;
  overdue: number;
};
type TaskRow = {
  id: string;
  title: string;
  due_at: Date;
  deal_id: string | null;
  contact_id: string | null;
  company_id: string | null;
};

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export async function listBriefSignals(client: Pick<pg.PoolClient, "query">): Promise<BriefSignals> {
  const deals = await client.query<DealRow>(
    `select * from (
       select d.id, d.name, s.name as stage_name, co.name as company_name, d.amount::text as amount,
              nullif(lower(btrim(c.email)), '') as contact_email, d.created_at, d.updated_at,
              n.last_note_at, t.last_done_at, t.overdue,
              greatest(n.last_note_at, t.last_done_at) as record_at,
              (d.updated_at < now() - make_interval(days => $2::int)) as stale
         from deals d
         left join pipeline_stages s on s.id = d.stage_id and s.workspace_id = d.workspace_id
         left join companies co on co.id = d.company_id and co.workspace_id = d.workspace_id
         left join contacts c on c.id = d.contact_id and c.workspace_id = d.workspace_id
         left join lateral (
           select max(created_at) as last_note_at from notes where deal_id = d.id and workspace_id = d.workspace_id
         ) n on true
         left join lateral (
           select max(completed_at) as last_done_at,
                  (count(*) filter (where completed_at is null and due_at < now()))::int as overdue
             from tasks where deal_id = d.id and workspace_id = d.workspace_id
         ) t on true
     ) x
      where x.stale or x.overdue > 0
         or coalesce(x.record_at, x.created_at) < now() - make_interval(days => $3::int)
      order by (x.stale::int + (x.overdue > 0)::int) desc, coalesce(x.record_at, x.created_at), x.id
      limit $1`,
    [MAX_CANDIDATES + 1, STAGE_STALE_DAYS, NO_ACTIVITY_DAYS],
  );
  const tasks = await client.query<TaskRow>(
    `select id, title, due_at, deal_id, contact_id, company_id
       from tasks
      where completed_at is null and due_at is not null
        and due_at < (date_trunc('day', now() at time zone 'UTC') + interval '1 day') at time zone 'UTC'
      order by due_at, id
      limit $1`,
    [MAX_TASKS],
  );
  return {
    deals: deals.rows.slice(0, MAX_CANDIDATES).map((r) => ({
      id: r.id,
      name: r.name,
      stageName: r.stage_name,
      companyName: r.company_name,
      amount: r.amount,
      contactEmail: r.contact_email,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
      lastNoteAt: iso(r.last_note_at),
      lastCompletedTaskAt: iso(r.last_done_at),
      overdueTaskCount: r.overdue,
    })),
    truncated: deals.rows.length > MAX_CANDIDATES,
    tasks: tasks.rows.map((r) => ({
      id: r.id,
      title: r.title,
      dueAt: r.due_at.toISOString(),
      dealId: r.deal_id,
      contactId: r.contact_id,
      companyId: r.company_id,
    })),
  };
}
