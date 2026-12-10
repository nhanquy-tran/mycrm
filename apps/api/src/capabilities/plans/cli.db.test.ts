import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runPlanSet } from "./cli";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

describe.skipIf(!enabled)("plan:set command (database)", () => {
  let pool: pg.Pool;

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  it("PLN-11 an unknown workspace changes nothing", async () => {
    const id = randomUUID();
    const count = async () =>
      (await pool.query<{ n: number }>("select count(*)::int as n from audit_events where workspace_id = $1 or row_id = $1::text", [id])).rows[0]?.n;
    const before = await count();
    const lines: string[] = [];
    const code = await runPlanSet([id, "pro"], { env: { DATABASE_URL: url }, log: (l) => lines.push(l) });
    expect(code).toBe(1);
    expect(lines.join("\n")).toContain("workspace not found");
    const forId = (await pool.query<{ n: number }>("select count(*)::int as n from audit_events where workspace_id = $1", [id])).rows[0]?.n;
    expect(forId).toBe(0);
    expect(await count()).toBe(before);
  });
});
