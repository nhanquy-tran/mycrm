import { randomUUID } from "node:crypto";
import { createAiRouter, type AiRouter, type ModelProvider } from "@mycrm/ai";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NotAdmittedError } from "../records";
import { pgCaptureStore } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

class InvalidAddressError extends Error {}
class TransientError extends Error {}

const isPermanent = (err: unknown) => err instanceof InvalidAddressError;

describe.skipIf(!enabled)("capture resolve on release (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Resolve')", [ws]);
    return ws;
  };

  type Seed = { status?: string; kind?: string | null; ageMinutes?: number; sender?: string };

  const seed = async (ws: string, s: Seed = {}) => {
    const sourceId = randomUUID();
    const released = s.status === "released";
    await pool.query(
      `insert into capture_items (workspace_id, source_id, sender, subject, snippet, status, kind, received_at, released_at)
       values ($1, $2, $3, 'Hello', 'Body', $4, $5, now() - make_interval(mins => $6::int), $7)`,
      [ws, sourceId, s.sender ?? "s@x.test", s.status ?? "held", released ? "business" : (s.kind ?? null), s.ageMinutes ?? 0, released ? new Date() : null],
    );
    return sourceId;
  };

  const rowOf = async (ws: string, sourceId: string) =>
    (await pool.query("select * from capture_items where workspace_id = $1 and source_id = $2", [ws, sourceId])).rows[0] as
      | Record<string, unknown>
      | undefined;

  const itemId = async (ws: string, sourceId: string) => String((await rowOf(ws, sourceId))?.id);

  const makeAi = (): AiRouter => {
    const provider: ModelProvider = {
      id: "fake",
      host: "fake.invalid",
      modelFor: (tier) => `fake-${tier}`,
      complete: (req) => {
        const text = req.task === "classify-mail" ? JSON.stringify({ kind: "business" }) : JSON.stringify({ verdict: "allow" });
        return Promise.resolve({ text, model: req.model, usage, costMicroUsd: 0 });
      },
    };
    return createAiRouter({
      resolveProvider: () => Promise.resolve(provider),
      budgetGate: { check: (_ws, task) => Promise.resolve({ allow: true, tier: task.tier }) },
      recorders: [],
    });
  };

  type Call = { workspaceId: string; itemId: string };
  const isHeld = (err: unknown) => err instanceof NotAdmittedError;
  const makeStore = (resolver?: (workspaceId: string, itemId: string) => Promise<void>, backoffMs = [0, 0]) =>
    pgCaptureStore(pool, makeAi(), resolver ? { resolver, isPermanent, isHeld, backoffMs } : undefined);

  const spy = (impl: (n: number, call: Call) => Promise<void> = () => Promise.resolve()) => {
    const calls: Call[] = [];
    const resolver = (workspaceId: string, id: string) => {
      calls.push({ workspaceId, itemId: id });
      return impl(calls.length, { workspaceId, itemId: id });
    };
    return { calls, resolver };
  };

  const openApp = async (ws: string | null) => {
    const c = await pool.connect();
    await c.query("begin");
    await c.query("set local role mycrm_app");
    if (ws) await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    return c;
  };

  const asApp = async (ws: string | null, sql: string, params: unknown[] = []) => {
    const c = await openApp(ws);
    try {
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

  it("CAP-50 another workspace and no workspace cannot see or change resolution state", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const source = await seed(a, { status: "released" });

    const seen = await asApp(b, "select id from capture_items where workspace_id = $1 and source_id = $2", [a, source]);
    expect(seen.rowCount).toBe(0);
    const updated = await asApp(b, "update capture_items set resolve_state = 'resolved' where workspace_id = $1 and source_id = $2", [a, source]);
    expect(updated.rowCount).toBe(0);
    const unset = await asApp(null, "select id from capture_items");
    expect(unset.rowCount).toBe(0);
    expect(await rowOf(a, source)).toMatchObject({ resolve_state: "pending", resolve_error: null, resolve_claimed_at: null });
  });

  it("CAP-51 a released item is resolved and marked resolved", async () => {
    const a = await newWorkspace();
    const source = await seed(a);
    const { calls, resolver } = spy();

    await makeStore(resolver).processHeldItem(a, source);

    const row = await rowOf(a, source);
    expect(row).toMatchObject({ status: "released", resolve_state: "resolved" });
    expect(calls).toEqual([{ workspaceId: a, itemId: String(row?.id) }]);
  });

  it("CAP-52 two transient failures then success", async () => {
    const a = await newWorkspace();
    const source = await seed(a, { status: "released" });
    const { calls, resolver } = spy((n) => (n <= 2 ? Promise.reject(new TransientError("down")) : Promise.resolve()));

    await makeStore(resolver).resolveItem(a, source);

    expect(calls).toHaveLength(3);
    expect(await rowOf(a, source)).toMatchObject({ resolve_state: "resolved" });
  });

  it("DEC-26 a refused item is attempted once per sweep, not three times", { timeout: 30_000 }, async () => {
    const a = await newWorkspace();
    const source = await seed(a, { status: "released" });
    let admitted = false;
    const { calls, resolver } = spy(() => (admitted ? Promise.resolve() : Promise.reject(new NotAdmittedError("level_off for bad@x.test"))));
    const store = makeStore(resolver, [60000, 60000]);

    const started = Date.now();
    await store.resolveItem(a, source);

    expect(Date.now() - started).toBeLessThan(10_000);
    expect(calls).toHaveLength(1);
    const row = await rowOf(a, source);
    expect(row).toMatchObject({ resolve_state: "pending", resolve_error: "NotAdmittedError" });
    expect(row?.resolve_claimed_at).not.toBeNull();
    for (const value of Object.values(row ?? {})) expect(JSON.stringify(value) ?? "").not.toContain("bad@x.test");

    await store.resolvePendingItems(a, 10);
    expect(calls).toHaveLength(1);

    await pool.query("update capture_items set resolve_claimed_at = now() - interval '6 minutes' where workspace_id = $1 and source_id = $2", [a, source]);
    admitted = true;
    await store.resolvePendingItems(a, 10);
    expect(calls).toHaveLength(2);
    expect(await rowOf(a, source)).toMatchObject({ resolve_state: "resolved" });
  });

  it("CAP-53 a transient outage is retried by a later sweep", async () => {
    const a = await newWorkspace();
    const source = await seed(a, { status: "released" });
    let healthy = false;
    const { calls, resolver } = spy(() => (healthy ? Promise.resolve() : Promise.reject(new TransientError("down"))));
    const store = makeStore(resolver);

    await store.resolveItem(a, source);
    expect(calls).toHaveLength(3);
    expect(await rowOf(a, source)).toMatchObject({ resolve_state: "pending", resolve_error: "retries_exhausted" });

    await store.resolvePendingItems(a, 10);
    expect(calls).toHaveLength(3);

    await pool.query("update capture_items set resolve_claimed_at = now() - interval '6 minutes' where workspace_id = $1 and source_id = $2", [a, source]);
    healthy = true;
    await store.resolvePendingItems(a, 10);
    expect(calls).toHaveLength(4);
    expect(await rowOf(a, source)).toMatchObject({ resolve_state: "resolved" });
  });

  it("CAP-54 a permanent error is marked failed once, without mail text", async () => {
    const a = await newWorkspace();
    const source = await seed(a, { status: "released" });
    const { calls, resolver } = spy(() => Promise.reject(new InvalidAddressError("bad@@x.test")));
    const store = makeStore(resolver);

    await store.resolveItem(a, source);
    await store.resolvePendingItems(a, 10);

    expect(calls).toHaveLength(1);
    const row = await rowOf(a, source);
    expect(row).toMatchObject({ resolve_state: "failed", resolve_error: "InvalidAddressError" });
    for (const [column, value] of Object.entries(row ?? {})) {
      if (column === "sender") continue;
      expect(JSON.stringify(value) ?? "").not.toContain("bad@@x.test");
    }
  });

  it("CAP-55 concurrent runs and reruns call the resolver once", async () => {
    const a = await newWorkspace();
    const source = await seed(a, { status: "released" });
    let open: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const { calls, resolver } = spy(() => gate);
    const store = makeStore(resolver);

    const first = store.resolveItem(a, source);
    const second = store.resolveItem(a, source);
    await new Promise((r) => setTimeout(r, 200));
    open();
    await Promise.all([first, second]);
    await store.resolveItem(a, source);
    await store.resolvePendingItems(a, 10);

    expect(calls).toHaveLength(1);
    expect(await rowOf(a, source)).toMatchObject({ resolve_state: "resolved" });
  });

  it("CAP-56 the item stays released when the resolver fails", async () => {
    const a = await newWorkspace();
    const source = await seed(a);
    const { resolver } = spy(() => Promise.reject(new TransientError("down")));

    await expect(makeStore(resolver).processHeldItem(a, source)).resolves.toBeUndefined();

    const row = await rowOf(a, source);
    expect(row).toMatchObject({ status: "released", resolve_state: "pending" });
    expect(row?.released_at).not.toBeNull();
  });

  it("CAP-57 held and classified items never reach the resolver", async () => {
    const a = await newWorkspace();
    const held = await seed(a);
    const personal = await seed(a, { kind: "personal" });
    const { calls, resolver } = spy();
    const store = makeStore(resolver);

    await store.resolveItem(a, held);
    await store.resolveItem(a, personal);
    await store.resolvePendingItems(a, 10);

    expect(calls).toHaveLength(0);
    for (const source of [held, personal]) expect(await rowOf(a, source)).toMatchObject({ resolve_state: "pending" });
  });

  it("CAP-58 the sweep takes unclaimed items first and continues past a failure", async () => {
    const a = await newWorkspace();
    // the expired item is the oldest by received_at, so only the claim ordering puts it last
    const expired = await seed(a, { status: "released", ageMinutes: 30 });
    const unclaimedOld = await seed(a, { status: "released", ageMinutes: 20 });
    const unclaimedNew = await seed(a, { status: "released", ageMinutes: 10 });
    await pool.query("update capture_items set resolve_claimed_at = now() - interval '6 minutes' where workspace_id = $1 and source_id = $2", [a, expired]);
    const ids = [await itemId(a, unclaimedOld), await itemId(a, unclaimedNew), await itemId(a, expired)];
    const { calls, resolver } = spy((n) => (n === 1 ? Promise.reject(new InvalidAddressError("x")) : Promise.resolve()));

    await makeStore(resolver).resolvePendingItems(a, 3);

    expect(calls.map((c) => c.itemId)).toEqual(ids);
    const states = await Promise.all([unclaimedOld, unclaimedNew, expired].map(async (s) => (await rowOf(a, s))?.resolve_state));
    expect(states.filter((s) => s === "failed")).toHaveLength(1);
    expect(states.filter((s) => s === "resolved")).toHaveLength(2);
  });

  it("CAP-59 a store without a resolver releases and leaves resolution pending", async () => {
    const a = await newWorkspace();
    const source = await seed(a);

    await makeStore().processHeldItem(a, source);

    expect(await rowOf(a, source)).toMatchObject({ status: "released", resolve_state: "pending" });
  });
});
