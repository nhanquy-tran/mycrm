import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withAppRole, withWorkspace } from "../workspaces";
import { listFirstValue } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);

describe.skipIf(!enabled)("first value lists (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];

  // owner-side statements run as the system so the audit trigger accepts them
  const owner = async (sql: string, params: unknown[] = []) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      const r = await c.query(sql, params);
      await c.query("commit");
      return r.rows as Record<string, unknown>[];
    } catch (err) {
      await c.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  };

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'First value')", [ws]);
    return ws;
  };
  const deal = async (
    ws: string,
    name: string,
    updated: Date,
    links: { stage?: string | null; company?: string | null; contact?: string | null; amount?: string | null } = {},
  ) =>
    String(
      (
        await owner(
          `insert into deals (workspace_id, name, stage_id, company_id, contact_id, amount, created_at, updated_at)
           values ($1, $2, $3, $4, $5, $6, $7, $7) returning id`,
          [ws, name, links.stage ?? null, links.company ?? null, links.contact ?? null, links.amount ?? null, updated],
        )
      )[0]?.id,
    );
  const contact = async (ws: string, first: string, last: string | null, created: Date, email: string | null = null) =>
    String(
      (
        await owner(
          "insert into contacts (workspace_id, first_name, last_name, email, created_at, updated_at) values ($1, $2, $3, $4, $5, $5) returning id",
          [ws, first, last, email, created],
        )
      )[0]?.id,
    );
  const company = async (ws: string, name: string) =>
    String((await owner("insert into companies (workspace_id, name) values ($1, $2) returning id", [ws, name]))[0]?.id);
  const stage = async (ws: string, name: string) =>
    String((await owner("insert into pipeline_stages (workspace_id, name) values ($1, $2) returning id", [ws, name]))[0]?.id);

  const run = (ws: string) => withWorkspace(pool, ws, (c) => listFirstValue(c));

  beforeAll(async () => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
  }, 120_000);

  afterAll(async () => {
    if (!pool) return;
    if (workspaces.length) await owner("delete from workspaces where id = any($1)", [workspaces]);
    await pool.end();
  });

  it("ONB-30 active deals are recent, ordered and limited", async () => {
    const ws = await newWorkspace();
    const st = await stage(ws, "Proposal");
    const co = await company(ws, "Acme");
    for (let d = 1; d <= 12; d++) await deal(ws, `Deal ${d}`, daysAgo(d), { stage: st, company: co, amount: "1500.50" });
    await deal(ws, "Old deal", daysAgo(100));
    // updated 0.5 days ago is the newest of all
    await deal(ws, "Bare deal", new Date(Date.now() - DAY / 2));

    const view = await run(ws);
    // 13 recent deals, limit 10: Bare deal, then Deal 1..9
    expect(view.deals.map((x) => x.name)).toEqual(["Bare deal", ...Array.from({ length: 9 }, (_, i) => `Deal ${i + 1}`)]);
    expect(view.deals.some((x) => x.name === "Old deal")).toBe(false);
    expect(view.deals[0]).toMatchObject({ stageName: null, companyName: null, amount: null });
    expect(view.deals[1]).toMatchObject({ stageName: "Proposal", companyName: "Acme", amount: "1500.50" });
    expect(typeof view.deals[1]?.id).toBe("string");
  });

  it("ONB-31 contacts rank by deal count and include contacts without deals", async () => {
    const ws = await newWorkspace();
    const a = await contact(ws, "Alice", "A", daysAgo(30));
    const b = await contact(ws, "Bob", "B", daysAgo(20));
    const c = await contact(ws, "Cara", "C", daysAgo(1));
    await deal(ws, "A1", daysAgo(2), { contact: a });
    await deal(ws, "A2", daysAgo(3), { contact: a });
    await deal(ws, "B1", daysAgo(4), { contact: b });
    await deal(ws, "B old", daysAgo(100), { contact: b });

    const view = await run(ws);
    // A: 2 active deals; B: 1 active (the 100-day deal is not active); C: 0
    expect(view.contacts.map((x) => [x.id, x.dealCount])).toEqual([
      [a, 2],
      [b, 1],
      [c, 0],
    ]);
  });

  it("ONB-34 another workspace's records are never shown", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    await deal(a, "A deal", daysAgo(1));
    await contact(a, "Ann", null, daysAgo(1));
    await deal(b, "B deal", daysAgo(1));
    await contact(b, "Ben", null, daysAgo(1));

    const view = await run(a);
    expect(view.deals.map((x) => x.name)).toEqual(["A deal"]);
    expect(view.contacts.map((x) => x.fullName)).toEqual(["Ann"]);

    const none = await withAppRole(pool, (c) => listFirstValue(c));
    expect(none.deals).toEqual([]);
    expect(none.contacts).toEqual([]);
  });

  it("ONB-35 first-name-only contacts and deals with cleared links", async () => {
    const ws = await newWorkspace();
    await contact(ws, "Ana", null, daysAgo(2));
    await contact(ws, "Bao", "Tran", daysAgo(3), "bao@x.test");
    const st = await stage(ws, "Gone stage");
    const co = await company(ws, "Gone co");
    await deal(ws, "Orphan", daysAgo(1), { stage: st, company: co });
    await owner("delete from companies where id = $1", [co]);
    await owner("delete from pipeline_stages where id = $1", [st]);

    const view = await run(ws);
    const byName = Object.fromEntries(view.contacts.map((x) => [x.fullName, x]));
    expect(Object.keys(byName).sort()).toEqual(["Ana", "Bao Tran"]);
    expect(byName["Ana"]?.email).toBeNull();
    expect(byName["Bao Tran"]?.email).toBe("bao@x.test");
    expect(view.deals).toHaveLength(1);
    expect(view.deals[0]).toMatchObject({ name: "Orphan", companyName: null, stageName: null });
  });
});
