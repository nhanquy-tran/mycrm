import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runPlanSet } from "./cli";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

describe.skipIf(!enabled)("plan:set command (database)", () => {
  let pool: pg.Pool;
  const created: string[] = [];

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [created]);
    await pool.end();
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

  const proWorkspace = async () => {
    const ws = randomUUID();
    created.push(ws);
    await pool.query("insert into workspaces (id, name, plan) values ($1, 'Plan cli', 'pro')", [ws]);
    await pool.query(
      "insert into autonomy_settings (workspace_id, action_class, level) values ($1, 'merge', 'do_silently'), ($1, 'stage_move', 'do_silently'), ($1, 'read', 'suggest')",
      [ws],
    );
    return ws;
  };
  const planOf = async (ws: string) =>
    (await pool.query<{ plan: string }>("select plan from workspaces where id = $1", [ws])).rows[0]?.plan;
  const levels = async (ws: string) =>
    Object.fromEntries(
      (
        await pool.query<{ action_class: string; level: string }>(
          "select action_class, level from autonomy_settings where workspace_id = $1",
          [ws],
        )
      ).rows.map((r) => [r.action_class, r.level]),
    );
  const levelAudits = async (ws: string) =>
    (
      await pool.query<{ actor_kind: string }>(
        "select actor_kind from audit_events where workspace_id = $1 and table_name = 'autonomy_settings' and operation = 'update'",
        [ws],
      )
    ).rows;

  it("PLN-20 pro to free lowers and audits each change", async () => {
    const ws = await proWorkspace();
    const run = (plan: string) => runPlanSet([ws, plan], { env: { DATABASE_URL: url }, log: () => undefined });

    expect(await run("free")).toBe(0);
    expect(await planOf(ws)).toBe("free");
    expect(await levels(ws)).toEqual({ merge: "do_and_tell", stage_move: "do_and_tell", read: "suggest" });
    const audits = await levelAudits(ws);
    expect(audits).toHaveLength(2);
    expect(audits.every((a) => a.actor_kind === "system")).toBe(true);

    expect(await run("free")).toBe(0);
    expect(await run("pro")).toBe(0);
    expect(await planOf(ws)).toBe("pro");
    expect(await levelAudits(ws)).toHaveLength(2);
    expect(await levels(ws)).toEqual({ merge: "do_and_tell", stage_move: "do_and_tell", read: "suggest" });
  });

  it("PLN-21 a failure while lowering rolls back the plan", async () => {
    const ws = await proWorkspace();
    const auditCount = async () =>
      (await pool.query<{ n: number }>("select count(*)::int as n from audit_events where workspace_id = $1", [ws])).rows[0]?.n;
    const before = await auditCount();
    const lines: string[] = [];
    const breaking = (connectionString: string): pg.Pool => {
      const real = createPool(connectionString);
      return new Proxy(real, {
        get(target, prop) {
          if (prop === "connect") {
            return async () => {
              const client = await target.connect();
              const run = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
              (client as unknown as { query: unknown }).query = (...args: unknown[]) =>
                typeof args[0] === "string" && /update\s+autonomy_settings/i.test(args[0])
                  ? Promise.reject(new Error("lowering failed"))
                  : run(...args);
              return client;
            };
          }
          const value = Reflect.get(target, prop) as unknown;
          return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
        },
      });
    };

    const code = await runPlanSet([ws, "free"], { env: { DATABASE_URL: url }, log: (l) => lines.push(l), createPool: breaking });
    expect(code).toBe(1);
    expect(lines.join("\n")).toContain("plan:set failed");
    expect(lines.join("\n")).not.toContain("lowering failed");
    expect(await planOf(ws)).toBe("pro");
    expect((await levels(ws)).merge).toBe("do_silently");
    expect(await auditCount()).toBe(before);
  });
});
