import { randomUUID } from "node:crypto";
import { createAiRouter, type AiRouter, type ModelProvider } from "@mycrm/ai";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pgCaptureStore } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

type Reply = "allow" | "hold" | "provider_error" | "invalid_output" | "cap_reached";
type Script = { sender?: Reply; thread?: Reply; classify?: Reply | "business" | "personal" | "internal" };

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

describe.skipIf(!enabled)("capture queue (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Capture')", [ws]);
    return ws;
  };

  // a router over a scripted provider; `calls` records each run in order
  const makeAi = (script: Script) => {
    const calls: { task: string; input: unknown }[] = [];
    const replyFor = (task: string): Script["classify"] & string =>
      (task === "check-sender" ? script.sender : task === "classify-mail" ? script.classify : script.thread) ??
      (task === "classify-mail" ? "business" : "allow");
    const provider: ModelProvider = {
      id: "fake",
      host: "fake.invalid",
      modelFor: (tier) => `fake-${tier}`,
      complete: (req) => {
        const r = replyFor(req.task);
        if (r === "provider_error") return Promise.reject(new Error("outage"));
        const text =
          r === "invalid_output"
            ? "not json {"
            : req.task === "classify-mail"
              ? JSON.stringify({ kind: r })
              : JSON.stringify({ verdict: r === "hold" ? "hold" : "allow" });
        return Promise.resolve({ text, model: req.model, usage, costMicroUsd: 0 });
      },
    };
    const inner = createAiRouter({
      resolveProvider: () => Promise.resolve(provider),
      budgetGate: {
        check: (_ws, task) =>
          Promise.resolve(replyFor(task.name) === "cap_reached" ? { allow: false } : { allow: true, tier: task.tier }),
      },
      recorders: [],
    });
    const ai: AiRouter = {
      run: (task, input, ctx) => {
        calls.push({ task: typeof task === "string" ? task : task.name, input });
        return inner.run(task, input, ctx);
      },
    };
    return { ai, calls };
  };

  const item = (over: Partial<{ sourceId: string; subject: string | null; snippet: string | null }> = {}) => ({
    sourceId: randomUUID(),
    sender: "sender@x.test",
    subject: "Hello" as string | null,
    snippet: "Hi there" as string | null,
    ...over,
  });

  const rowOf = async (ws: string, sourceId: string) =>
    (await pool.query("select * from capture_items where workspace_id = $1 and source_id = $2", [ws, sourceId])).rows as Record<
      string,
      unknown
    >[];

  const codeOf = async (p: Promise<unknown>) => {
    try {
      await p;
      return undefined;
    } catch (e) {
      return (e as { code?: string }).code;
    }
  };

  const openApp = async (ws: string | null) => {
    const c = await pool.connect();
    await c.query("begin");
    await c.query("set local role mycrm_app");
    if (ws) await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    return c;
  };

  // runs sql as mycrm_app in its own rolled-back transaction
  const asApp = async (ws: string | null, sql: string, params: unknown[] = []) => {
    const c = await openApp(ws);
    try {
      const r = await c.query(sql, params);
      return { rows: r.rows as Record<string, unknown>[], rowCount: r.rowCount ?? 0, code: undefined as string | undefined };
    } catch (e) {
      return { rows: [], rowCount: 0, code: (e as { code?: string }).code };
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  };

  const ownerInsert = (ws: string, sourceId: string) =>
    pool.query("insert into capture_items (workspace_id, source_id, sender) values ($1, $2, 'o@x.test')", [ws, sourceId]);

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.end();
  });

  it("CAP-01 another workspace and no workspace see nothing", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const sa = randomUUID();
    const sb = randomUUID();
    await ownerInsert(a, sa);
    await ownerInsert(b, sb);

    const seen = await asApp(a, "select workspace_id from capture_items where workspace_id = any($1)", [[a, b]]);
    expect(seen.rows.map((r) => r.workspace_id)).toEqual([a]);

    const upd = await asApp(a, "update capture_items set status = 'released' where workspace_id = $1", [b]);
    expect(upd.rowCount).toBe(0);
    expect((await rowOf(b, sb))[0]?.status).toBe("held");

    const ins = await asApp(a, "insert into capture_items (workspace_id, source_id, sender) values ($1, 'x', 'o@x.test')", [b]);
    expect(ins.code).toBe("42501");

    const none = await asApp(null, "select 1 from capture_items");
    expect(none.rows).toHaveLength(0);
  });

  it("CAP-02 an inserted item is held with no verdicts", async () => {
    const a = await newWorkspace();
    const { ai } = makeAi({});
    const store = pgCaptureStore(pool, ai);
    const m = item({ sourceId: "m1" });
    await store.insertHeldItem(a, m);
    const rows = await rowOf(a, "m1");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      workspace_id: a,
      sender: "sender@x.test",
      subject: "Hello",
      snippet: "Hi there",
      status: "held",
      sender_verdict: null,
      thread_verdict: null,
    });
    expect(rows[0]?.received_at).toBeInstanceOf(Date);
  });

  it("CAP-04 both checks allow releases the item", async () => {
    const a = await newWorkspace();
    const { ai, calls } = makeAi({ sender: "allow", thread: "allow" });
    const store = pgCaptureStore(pool, ai);
    const m = item();
    await store.insertHeldItem(a, m);
    await store.processHeldItem(a, m.sourceId);
    const row = (await rowOf(a, m.sourceId))[0];
    expect(row).toMatchObject({ status: "released", sender_verdict: "allow", thread_verdict: "allow", kind: "business" });
    expect(row?.released_at).toBeInstanceOf(Date);
    expect(calls.map((c) => c.task)).toEqual(["check-sender", "check-thread", "classify-mail"]);

    const other = item();
    await store.insertHeldItem(a, other);
    const bad = await asApp(a, "update capture_items set status = 'released' where workspace_id = $1 and source_id = $2", [
      a,
      other.sourceId,
    ]);
    expect(bad.code).toBe("23514");
  });

  it("CAP-05 a hold verdict from either check keeps it held", async () => {
    const a = await newWorkspace();
    const first = makeAi({ sender: "hold" });
    const m1 = item();
    await pgCaptureStore(pool, first.ai).insertHeldItem(a, m1);
    await pgCaptureStore(pool, first.ai).processHeldItem(a, m1.sourceId);
    const r1 = (await rowOf(a, m1.sourceId))[0];
    expect(r1).toMatchObject({ status: "held", held_reason: "sender", released_at: null });
    expect(first.calls.map((c) => c.task)).toEqual(["check-sender"]);

    const second = makeAi({ sender: "allow", thread: "hold" });
    const m2 = item();
    await pgCaptureStore(pool, second.ai).insertHeldItem(a, m2);
    await pgCaptureStore(pool, second.ai).processHeldItem(a, m2.sourceId);
    const r2 = (await rowOf(a, m2.sourceId))[0];
    expect(r2).toMatchObject({ status: "held", held_reason: "thread", released_at: null });
  });

  it("CAP-06 an outage, invalid output and cap denial all stay held", async () => {
    const a = await newWorkspace();
    for (const reply of ["provider_error", "invalid_output", "cap_reached"] as const) {
      const { ai } = makeAi({ sender: reply });
      const store = pgCaptureStore(pool, ai);
      const m = item();
      await store.insertHeldItem(a, m);
      await store.processHeldItem(a, m.sourceId);
      const row = (await rowOf(a, m.sourceId))[0];
      expect(row, reply).toMatchObject({ status: "held", held_reason: reply, released_at: null });
    }
  });

  it("CAP-07 an item held by an outage is released when the provider recovers", async () => {
    const a = await newWorkspace();
    const m = item();
    const down = pgCaptureStore(pool, makeAi({ sender: "provider_error" }).ai);
    await down.insertHeldItem(a, m);
    await down.processHeldItem(a, m.sourceId);
    expect((await rowOf(a, m.sourceId))[0]?.status).toBe("held");

    await pgCaptureStore(pool, makeAi({}).ai).processHeldItem(a, m.sourceId);
    const rows = await rowOf(a, m.sourceId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: "released",
      sender_verdict: "allow",
      thread_verdict: "allow",
      kind: "business",
      held_reason: null,
    });
  });

  it("CAP-08 two concurrent inserts for the same source keep one row", async () => {
    const a = await newWorkspace();
    const sql = "insert into capture_items (workspace_id, source_id, sender) values ($1, 'm1', 'o@x.test')";
    const c1 = await openApp(a);
    const c2 = await openApp(a);
    try {
      await c1.query(sql, [a]);
      const second = codeOf(c2.query(sql, [a])); // waits on c1's uncommitted row
      await c1.query("commit");
      expect(await second).toBe("23505");
    } finally {
      await c1.query("rollback").catch(() => undefined);
      await c2.query("rollback").catch(() => undefined);
      c1.release();
      c2.release();
    }
    expect(await rowOf(a, "m1")).toHaveLength(1);

    const { ai } = makeAi({});
    const store = pgCaptureStore(pool, ai);
    await store.processHeldItem(a, "m1");
    const before = (await rowOf(a, "m1"))[0];
    expect(before?.status).toBe("released");
    await store.insertHeldItem(a, item({ sourceId: "m1" }));
    const after = await rowOf(a, "m1");
    expect(after).toHaveLength(1);
    expect(after[0]).toEqual(before);
  });

  it("CAP-09 a held item with null subject and snippet is released when both checks allow", async () => {
    const a = await newWorkspace();
    const { ai, calls } = makeAi({});
    const store = pgCaptureStore(pool, ai);
    const m = item({ subject: null, snippet: null });
    await store.insertHeldItem(a, m);
    await store.processHeldItem(a, m.sourceId);
    expect(calls.find((c) => c.task === "check-thread")?.input).toEqual({ subject: "", snippet: "" });
    const row = (await rowOf(a, m.sourceId))[0];
    expect(calls.find((c) => c.task === "classify-mail")?.input).toMatchObject({ subject: "", snippet: "" });
    expect(row).toMatchObject({
      status: "released",
      sender_verdict: "allow",
      thread_verdict: "allow",
      kind: "business",
      held_reason: null,
    });
  });
});
