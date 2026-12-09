import { randomUUID } from "node:crypto";
import { createAiRouter, type AiRouter, type ModelProvider } from "@mycrm/ai";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pgCaptureStore } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

type Classify = "personal" | "internal" | "business" | "provider_error" | "invalid_output" | "cap_reached";

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

describe.skipIf(!enabled)("capture classifier (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Classifier')", [ws]);
    return ws;
  };

  // both checks allow; classify-mail replies as scripted; `calls` records task names
  const makeAi = (classify: Classify) => {
    const calls: string[] = [];
    const provider: ModelProvider = {
      id: "fake",
      host: "fake.invalid",
      modelFor: (tier) => `fake-${tier}`,
      complete: (req) => {
        if (req.task !== "classify-mail") {
          return Promise.resolve({ text: JSON.stringify({ verdict: "allow" }), model: req.model, usage, costMicroUsd: 0 });
        }
        if (classify === "provider_error") return Promise.reject(new Error("outage"));
        const text = classify === "invalid_output" ? "not json {" : JSON.stringify({ kind: classify });
        return Promise.resolve({ text, model: req.model, usage, costMicroUsd: 0 });
      },
    };
    const inner = createAiRouter({
      resolveProvider: () => Promise.resolve(provider),
      budgetGate: {
        check: (_ws, task) =>
          Promise.resolve(classify === "cap_reached" && task.name === "classify-mail" ? { allow: false } : { allow: true, tier: task.tier }),
      },
      recorders: [],
    });
    const ai: AiRouter = {
      run: (task, input, ctx) => {
        calls.push(typeof task === "string" ? task : task.name);
        return inner.run(task, input, ctx);
      },
    };
    return { ai, calls };
  };

  const item = () => ({ sourceId: randomUUID(), sender: "s@x.test", subject: "Hi" as string | null, snippet: "There" as string | null });

  const rowOf = async (ws: string, sourceId: string) =>
    (await pool.query("select * from capture_items where workspace_id = $1 and source_id = $2", [ws, sourceId])).rows[0] as
      | Record<string, unknown>
      | undefined;

  const asApp = async (ws: string | null, sql: string, params: unknown[] = []) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role mycrm_app");
      if (ws) await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
      await c.query("select set_config('app.actor_kind', 'system', true)");
      const r = await c.query(sql, params);
      return { rows: r.rows as Record<string, unknown>[], rowCount: r.rowCount ?? 0 };
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  };

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.end();
  });

  it("CAP-31 another workspace cannot see or change kind", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const m = item();
    await pgCaptureStore(pool, makeAi("personal").ai).insertHeldItem(a, m);
    await pgCaptureStore(pool, makeAi("personal").ai).processHeldItem(a, m.sourceId);

    const own = await asApp(a, "select kind from capture_items where workspace_id = $1 and source_id = $2", [a, m.sourceId]);
    expect(own.rows).toEqual([{ kind: "personal" }]);

    const other = await asApp(b, "select kind from capture_items where workspace_id = $1", [a]);
    expect(other.rows).toHaveLength(0);
    const upd = await asApp(b, "update capture_items set kind = 'business' where workspace_id = $1", [a]);
    expect(upd.rowCount).toBe(0);
    expect((await rowOf(a, m.sourceId))?.kind).toBe("personal");

    const none = await asApp(null, "select kind from capture_items");
    expect(none.rows).toHaveLength(0);
  });

  it("CAP-32 personal and internal mail never releases", async () => {
    const a = await newWorkspace();
    for (const kind of ["personal", "internal"] as const) {
      const { ai } = makeAi(kind);
      const store = pgCaptureStore(pool, ai);
      const m = item();
      await store.insertHeldItem(a, m);
      await store.processHeldItem(a, m.sourceId);
      expect(await rowOf(a, m.sourceId), kind).toMatchObject({ status: "held", kind, released_at: null });
    }
    const released = await pool.query("select count(*)::text as n from capture_items where workspace_id = $1 and status = 'released'", [a]);
    expect(released.rows[0]?.n).toBe("0");
  });

  it("CAP-33 a classifier outage, invalid output and cap denial stay held", async () => {
    const a = await newWorkspace();
    for (const reply of ["provider_error", "invalid_output", "cap_reached"] as const) {
      const { ai } = makeAi(reply);
      const store = pgCaptureStore(pool, ai);
      const m = item();
      await store.insertHeldItem(a, m);
      await store.processHeldItem(a, m.sourceId);
      expect(await rowOf(a, m.sourceId), reply).toMatchObject({ status: "held", kind: null, held_reason: reply, released_at: null });
    }
  });

  it("CAP-34 a terminal item is not reclassified", async () => {
    const a = await newWorkspace();
    const m = item();
    const first = pgCaptureStore(pool, makeAi("personal").ai);
    await first.insertHeldItem(a, m);
    await first.processHeldItem(a, m.sourceId);

    const again = makeAi("business");
    await pgCaptureStore(pool, again.ai).processHeldItem(a, m.sourceId);
    expect(again.calls).not.toContain("classify-mail");
    expect(await rowOf(a, m.sourceId)).toMatchObject({ status: "held", kind: "personal", released_at: null });
  });
});
