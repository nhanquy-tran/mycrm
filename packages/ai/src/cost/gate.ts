import type { BudgetGate, Tier } from "../router/index.ts";
import type { InWorkspace } from "./types.ts";

const USD = 1_000_000;
const FALLBACK_CAP_USD = 25;

export function parseDefaultCap(value: string | undefined): number {
  const n = Number(value);
  const usd = value !== undefined && value.trim() !== "" && Number.isFinite(n) && n > 0 ? n : FALLBACK_CAP_USD;
  return Math.round(usd * USD);
}

const LOWER: Record<Tier, Tier> = { large: "mid", mid: "small", small: "small" };

export function createBudgetGate(opts: { inWorkspace: InWorkspace; defaultCapMicroUsd: number }): BudgetGate {
  return {
    async check(workspaceId, task) {
      const { cap, spent } = await opts.inWorkspace(workspaceId, async (client) => {
        const r = await client.query<{ cap: string | null; spent: string | null }>(
          `select (select monthly_cap_micro_usd::text from ai_budgets where workspace_id = $1) as cap,
                  (select spent_micro_usd::text from ai_spend_months
                    where workspace_id = $1 and month = date_trunc('month', now() at time zone 'utc')::date) as spent`,
          [workspaceId],
        );
        const row = r.rows[0];
        return { cap: row?.cap == null ? opts.defaultCapMicroUsd : Number(row.cap), spent: Number(row?.spent ?? 0) };
      });
      if (spent >= cap) return task.essential ? { allow: true, tier: "small" } : { allow: false };
      if (spent >= cap * 0.8) return { allow: true, tier: LOWER[task.tier] };
      return { allow: true, tier: task.tier };
    },
  };
}
