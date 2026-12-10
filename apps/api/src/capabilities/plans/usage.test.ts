import type pg from "pg";
import { describe, expect, it } from "vitest";
import type { AiUsageDeps } from "../ai-usage";
import { readPlanUsage } from "./usage";

const USD = 1_000_000;

const fakeDeps = (): AiUsageDeps => {
  const client = {
    query: async (sql: string) => {
      if (sql.includes("ai_budgets")) return { rows: [{ month: "2026-12", cap: String(20 * USD), spent: String(4.5 * USD) }] };
      if (sql.includes("autonomy_settings")) return { rows: [] };
      if (sql.includes("workspace_members")) return { rows: [{ count: 3 }] };
      return { rows: [{ plan: "pro" }] };
    },
    release: () => undefined,
  };
  return {
    inWorkspace: (async (_ws: string, fn: (c: pg.PoolClient) => Promise<unknown>) => fn(client as unknown as pg.PoolClient)) as AiUsageDeps["inWorkspace"],
    defaultCapMicroUsd: 25 * USD,
  };
};

describe("plan usage", () => {
  it("PLN-41 spend against the cap", async () => {
    const view = await readPlanUsage(fakeDeps(), "00000000-0000-4000-8000-000000000001");
    // 4.50 / 20.00 = 22.5% -> 22 (readUsage floors), below 80% so normal
    expect(view.usage.aiSpend).toEqual({ month: "2026-12", spentUsd: 4.5, capUsd: 20, percent: 22, state: "normal" });
  });
});
