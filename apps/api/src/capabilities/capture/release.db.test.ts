import { randomUUID } from "node:crypto";
import { createAiRouter, type AiRouter, type ModelProvider } from "@mycrm/ai";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCaptureRouter, listHeldWorkspaces, pgCaptureStore, runReleaseTick } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

type Mode = "business" | "by-subject" | "provider_error";

describe.skipIf(!enabled)("capture release worker (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Release')", [ws]);
    return ws;
  };

  type Seed = { status?: string; kind?: string | null; reason?: string | null; subject?: string; ageMinutes?: number };

  // inserts a row directly as the owner with a chosen state and age (older = larger ageMinutes)
  const seed = async (ws: string, s: Seed = {}) => {
    const sourceId = randomUUID();
    const released = s.status === "released";
    await pool.query(
      `insert into capture_items (workspace_id, source_id, sender, subject, snippet, status, kind, held_reason, received_at, released_at)
       values ($1, $2, 's@x.test', $3, 'Body', $4, $5, $6, now() - make_interval(mins => $7::int), $8)`,
      [
        ws,
        sourceId,
        s.subject ?? "Hello",
        s.status ?? "held",
        released ? "business" : (s.kind ?? null),
        s.reason ?? null,
        s.ageMinutes ?? 0,
        released ? new Date() : null,
      ],
    );
    return sourceId;
  };

  const rowOf = async (ws: string, sourceId: string) =>
    (await pool.query("select * from capture_items where workspace_id = $1 and source_id = $2", [ws, sourceId])).rows[0] as
      | Record<string, unknown>
      | undefined;

  // both checks allow; classify-mail answers by mode ("by-subject": a subject containing PERSONAL is personal)
  const makeAi = (mode: Mode) => {
    const calls: { workspaceId: string; task: string }[] = [];
    const provider: ModelProvider = {
      id: "fake",
      host: "fake.invalid",
      modelFor: (tier) => `fake-${tier}`,
      complete: (req) => {
        if (mode === "provider_error") return Promise.reject(new Error("outage"));
        let text = JSON.stringify({ verdict: "allow" });
        if (req.task === "classify-mail") {
          const kind = mode === "by-subject" && req.user.includes("PERSONAL") ? "personal" : "business";
          text = JSON.stringify({ kind });
        }
        return Promise.resolve({ text, model: req.model, usage, costMicroUsd: 0 });
      },
    };
    const inner = createAiRouter({
      resolveProvider: () => Promise.resolve(provider),
      budgetGate: { check: (_ws, task) => Promise.resolve({ allow: true, tier: task.tier }) },
      recorders: [],
    });
    const ai: AiRouter = {
      run: (task, input, ctx) => {
        calls.push({ workspaceId: ctx.workspaceId, task: typeof task === "string" ? task : task.name });
        return inner.run(task, input, ctx);
      },
    };
    return { ai, calls };
  };

  // the database is shared with other test files: only touch this test's workspaces
  const scoped = (ai: AiRouter, mine: string[]) => {
    const real = pgCaptureStore(pool, ai);
    return {
      listHeldSourceIds: (ws: string, limit: number) => (mine.includes(ws) ? real.listHeldSourceIds(ws, limit) : Promise.resolve([])),
      processHeldItem: (ws: string, id: string) => (mine.includes(ws) ? real.processHeldItem(ws, id) : Promise.resolve()),
    };
  };

  const asApp = async <T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role mycrm_app");
      return await fn(c);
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

  it("CAP-60 only workspaces with unclassified held items are returned as ids", async () => {
    const [a, b, c, d] = [await newWorkspace(), await newWorkspace(), await newWorkspace(), await newWorkspace()];
    await seed(a);
    await seed(b);
    await seed(b);
    await seed(c, { status: "released" });
    await seed(c, { kind: "personal" });
    await seed(d, { reason: "sender" });

    // runs as mycrm_app with no workspace set
    const appPool = { query: (sql: string, params?: unknown[]) => asApp((cl) => cl.query(sql, params)) } as unknown as pg.Pool;
    const ids = await listHeldWorkspaces(appPool);
    const mine = ids.filter((id) => workspaces.includes(id));
    expect([...mine].sort()).toEqual([a, b].sort());
    expect(new Set(ids).size).toBe(ids.length);

    const rights = await pool.query(
      `select has_function_privilege('mycrm_app', 'list_held_workspaces()', 'execute') as app,
              coalesce(bool_or(a.grantee = 0), false) as public
         from pg_proc p
         left join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a on true
        where p.proname = 'list_held_workspaces'`,
    );
    expect(rights.rows[0]).toEqual({ app: true, public: false });
  });

  it("CAP-61 the list is scoped, ordered and limited", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const old = await seed(a, { ageMinutes: 30 });
    const mid = await seed(a, { ageMinutes: 20 });
    await seed(a, { ageMinutes: 10 });
    await seed(a, { status: "released", ageMinutes: 40 });
    await seed(a, { kind: "personal", ageMinutes: 50 });
    await seed(b, { ageMinutes: 60 });

    const store = pgCaptureStore(pool, makeAi("business").ai);
    expect(await store.listHeldSourceIds(a, 2)).toEqual([old, mid]);
  });

  it("CAP-61 items held by a final verdict are not listed", async () => {
    const a = await newWorkspace();
    await seed(a, { reason: "sender", ageMinutes: 60 });
    await seed(a, { reason: "thread", ageMinutes: 50 });
    await seed(a, { reason: "input_invalid", ageMinutes: 40 });
    const outage = await seed(a, { reason: "provider_error", ageMinutes: 30 });
    const cap = await seed(a, { reason: "cap_reached", ageMinutes: 20 });
    const fresh = await seed(a, { reason: null, ageMinutes: 10 });

    const store = pgCaptureStore(pool, makeAi("business").ai);
    expect(await store.listHeldSourceIds(a, 50)).toEqual([outage, cap, fresh]);
  });

  it("CAP-62 business is released and personal stays held across workspaces", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const aBusiness = await seed(a, { subject: "Quote please" });
    const aPersonal = await seed(a, { subject: "PERSONAL dinner" });
    const bBusiness = await seed(b, { subject: "Invoice" });
    const { ai, calls } = makeAi("by-subject");

    await runReleaseTick({ pool, store: scoped(ai, [a, b]) });

    expect(await rowOf(a, aBusiness)).toMatchObject({ status: "released", kind: "business" });
    expect((await rowOf(a, aBusiness))?.released_at).not.toBeNull();
    expect(await rowOf(b, bBusiness)).toMatchObject({ status: "released", kind: "business" });
    expect((await rowOf(b, bBusiness))?.released_at).not.toBeNull();
    expect(await rowOf(a, aPersonal)).toMatchObject({ status: "held", kind: "personal", released_at: null });
    expect(calls.filter((c) => c.workspaceId === a)).not.toHaveLength(0);
    expect(calls.filter((c) => c.workspaceId === b)).not.toHaveLength(0);
  });

  it("CAP-64 an outage leaves items held and recovery releases them", async () => {
    const a = await newWorkspace();
    const one = await seed(a, { ageMinutes: 2 });
    const two = await seed(a, { ageMinutes: 1 });

    await runReleaseTick({ pool, store: scoped(makeAi("provider_error").ai, [a]) });
    for (const id of [one, two]) {
      expect(await rowOf(a, id)).toMatchObject({ status: "held", held_reason: "provider_error", released_at: null });
    }

    await runReleaseTick({ pool, store: scoped(makeAi("business").ai, [a]) });
    for (const id of [one, two]) {
      const row = await rowOf(a, id);
      expect(row).toMatchObject({ status: "released", held_reason: null });
      expect(row?.released_at).not.toBeNull();
    }
  });

  it("CAP-66 sixty held items take two ticks", async () => {
    const a = await newWorkspace();
    for (let i = 0; i < 50; i++) await seed(a, { reason: "sender", ageMinutes: 1000 + i });
    const ids: string[] = [];
    for (let i = 0; i < 60; i++) ids.push(await seed(a, { ageMinutes: 100 - i })); // ids[0] is the oldest
    const { ai, calls } = makeAi("business");
    const store = scoped(ai, [a]);

    await runReleaseTick({ pool, store });
    const states = async () =>
      (await pool.query("select source_id, status from capture_items where workspace_id = $1 and held_reason is distinct from 'sender'", [a]))
        .rows as { source_id: string; status: string }[];
    const first = await states();
    const releasedIds = first.filter((r) => r.status === "released").map((r) => r.source_id);
    expect(releasedIds.sort()).toEqual(ids.slice(0, 50).sort());
    expect(first.filter((r) => r.status === "held")).toHaveLength(10);

    await runReleaseTick({ pool, store });
    expect((await states()).filter((r) => r.status === "released")).toHaveLength(60);

    // 60 items x 3 model calls; none for the 50 sender-held rows
    expect(calls).toHaveLength(180);
  });

  it("CAP-68 no key and no setting leaves items held and makes no request", async () => {
    const a = await newWorkspace();
    const id = await seed(a);
    let fetched = 0;
    const ai = createCaptureRouter({
      pool,
      env: {},
      encryptionKey: Buffer.alloc(32, 1),
      fetch: (async () => {
        fetched += 1;
        return new Response("{}");
      }) as typeof fetch,
    });

    await runReleaseTick({ pool, store: scoped(ai, [a]) });

    const row = await rowOf(a, id);
    expect(row).toMatchObject({ status: "held", released_at: null });
    expect(row?.held_reason).toEqual(expect.any(String));
    expect(fetched).toBe(0);
  });
});
