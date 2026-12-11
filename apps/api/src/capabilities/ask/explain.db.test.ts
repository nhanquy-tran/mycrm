import { databaseEnabled, useDatabase } from "@mycrm/db/testing";
import { describe, expect, it } from "vitest";
import { listTotalDeals } from "../records";
import { withAppRole, withWorkspace } from "../workspaces";

describe.skipIf(!databaseEnabled)("explain total deals (database)", () => {
  const { pool, newWorkspace, seedDeal } = useDatabase({ workspaceName: "Explain total tests" });

  const addStage = async (ws: string, name: string, position: number) =>
    (
      await pool.query<{ id: string }>("insert into pipeline_stages (workspace_id, name, position) values ($1, $2, $3) returning id", [
        ws,
        name,
        position,
      ])
    ).rows[0]?.id as string;

  const addDeal = (ws: string, name: string, amount: string | null, stage: string | null) =>
    seedDeal(ws, { name, amount, stage_id: stage });

  const list = (ws: string, stage: string | null, limit = 50) => withWorkspace(pool, ws, (client) => listTotalDeals(client, stage, limit));

  it("ASK-20 a stage total lists its deals and counts a missing amount as 0", async () => {
    const ws = await newWorkspace();
    const qualified = await addStage(ws, "Qualified", 1);
    const fresh = await addStage(ws, "New", 0);
    await addDeal(ws, "Big", "1000.00", qualified);
    await addDeal(ws, "Small", "250.50", qualified);
    await addDeal(ws, "Unpriced", null, qualified);
    await addDeal(ws, "Elsewhere", "400.00", fresh);

    const result = await list(ws, qualified);

    // 1000.00 + 250.50 + 0 = 1250.50
    expect(result?.total).toBe("1250.50");
    expect(result?.count).toBe(3);
    expect(result?.truncated).toBe(false);
    expect(result?.deals.map((d) => d.amount)).toEqual(["1000.00", "250.50", null]);
    expect(result?.deals.map((d) => d.name)).toEqual(["Big", "Small", "Unpriced"]);
  });

  it("ASK-20 a pipeline total covers every deal and lists the top 50", async () => {
    const ws = await newWorkspace();
    const a = await addStage(ws, "A", 0);
    const b = await addStage(ws, "B", 1);
    for (let i = 0; i < 60; i++) await addDeal(ws, `Deal ${i}`, "10.00", i < 20 ? a : i < 40 ? b : null);

    const result = await list(ws, null);

    // 60 x 10.00 = 600.00
    expect(result?.total).toBe("600.00");
    expect(result?.count).toBe(60);
    expect(result?.truncated).toBe(true);
    expect(result?.deals).toHaveLength(50);
  });

  it("ASK-21 another workspace's deals and stages are invisible", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const stageB = await addStage(b, "Qualified", 0);
    await addDeal(b, "B deal one", "700.00", stageB);
    await addDeal(b, "B deal two", "300.00", null);
    await addDeal(a, "A deal", "5.00", null);

    const pipeline = await list(a, null);
    const missing = await list(a, stageB);
    const unset = await withAppRole(pool, (client) => listTotalDeals(client, null, 50));

    expect(pipeline?.total).toBe("5.00");
    expect(pipeline?.count).toBe(1);
    expect(pipeline?.deals.map((d) => d.name)).toEqual(["A deal"]);
    expect(missing).toBeNull();
    expect(unset?.count).toBe(0);
    expect(unset?.deals).toEqual([]);
  });
});
