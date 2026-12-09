import type { Actor, AiUsageView } from "@mycrm/shared";
import type { InWorkspace } from "./types.ts";

const USD = 1_000_000;
const cents = (micro: number) => Math.round(micro / 10_000) / 100;

type UsageOpts = { inWorkspace: InWorkspace; defaultCapMicroUsd: number };

export async function readUsage(opts: UsageOpts, workspaceId: string): Promise<AiUsageView> {
  return opts.inWorkspace(workspaceId, async (client) => {
    const r = await client.query<{ month: string; cap: string | null; spent: string | null }>(
      `select to_char(date_trunc('month', now() at time zone 'utc'), 'YYYY-MM') as month,
              (select monthly_cap_micro_usd::text from ai_budgets where workspace_id = $1) as cap,
              (select spent_micro_usd::text from ai_spend_months
                where workspace_id = $1 and month = date_trunc('month', now() at time zone 'utc')::date) as spent`,
      [workspaceId],
    );
    const row = r.rows[0];
    const cap = row?.cap == null ? opts.defaultCapMicroUsd : Number(row.cap);
    const spent = Number(row?.spent ?? 0);
    const ratio = spent / cap;
    return {
      month: row?.month ?? "",
      spentUsd: cents(spent),
      capUsd: cents(cap),
      percent: Math.floor(ratio * 100),
      state: ratio >= 1 ? "stopped" : ratio >= 0.8 ? "step_down" : "normal",
    };
  });
}

export async function setMonthlyCap(opts: UsageOpts, workspaceId: string, monthlyCapUsd: number, actor: Actor): Promise<void> {
  await opts.inWorkspace(
    workspaceId,
    (client) =>
      client.query(
        `insert into ai_budgets (workspace_id, monthly_cap_micro_usd, updated_by) values ($1, $2, $3)
         on conflict (workspace_id) do update
         set monthly_cap_micro_usd = excluded.monthly_cap_micro_usd, updated_by = excluded.updated_by, updated_at = now()`,
        [workspaceId, Math.round(monthlyCapUsd * USD), actor.id],
      ),
    actor,
  );
}
