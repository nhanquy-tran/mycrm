import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type { Actor } from "@mycrm/shared";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemoryError, pgMemoryStore, type FactInput } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

type Row = Record<string, unknown>;

const HOUR = 3_600_000;

describe.skipIf(!enabled)("memory retire stays retired (database)", () => {
  let pool: pg.Pool;
  const person = (): Actor => ({ kind: "person", id: randomUUID() });
  const system: Actor = { kind: "system", id: null };

  beforeAll(() => {
    pool = createPool(url as string);
  });
  afterAll(async () => {
    await pool?.end();
  });

  const newWorkspace = async () => {
    const ws = randomUUID();
    await pool.query("insert into workspaces (id, name) values ($1, 'Retire durable')", [ws]);
    return ws;
  };
  const contact = async (ws: string) =>
    String((await pool.query("insert into contacts (workspace_id, first_name) values ($1, 'Ada') returning id", [ws])).rows[0].id);
  const evidence = async (ws: string, recordId: string) =>
    String(
      (
        await pool.query(
          `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
           values ($1, 'contacts', $2, 'email', 'v', 'message', 'm1', 'q', 'test-model', 'extract', 0.8) returning id`,
          [ws, recordId],
        )
      ).rows[0].id,
    );
  // owner insert of an active fact valid from now
  const seedActive = async (ws: string, subjectId: string, predicate: string, object: string, source: "ai" | "person" = "ai") => {
    const ev = source === "ai" ? await evidence(ws, subjectId) : null;
    return String(
      (
        await pool.query(
          `insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, source, evidence_id)
           values ($1, 'contacts', $2, $3, $4, now(), $5, $6) returning id`,
          [ws, subjectId, predicate, object, source, ev],
        )
      ).rows[0].id,
    );
  };
  // owner insert of a fact valid for the day before `retiredAt` and retired at `retiredAt`; retiredBy null mimics a row from before the column
  const seedRetired = async (
    ws: string,
    subjectId: string,
    predicate: string,
    object: string,
    retiredAt: Date,
    retiredBy: "person" | "ai" | null,
  ) => {
    const ev = await evidence(ws, subjectId);
    const id = String(
      (
        await pool.query(
          `insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, valid_to, retired_at, source, evidence_id)
           values ($1, 'contacts', $2, $3, $4, $5::timestamptz - interval '1 day', $5, $5, 'ai', $6) returning id`,
          [ws, subjectId, predicate, object, retiredAt, ev],
        )
      ).rows[0].id,
    );
    if (retiredBy) await pool.query("update facts set retired_by = $2 where id = $1", [id, retiredBy]);
    return id;
  };
  const facts = async (ws: string): Promise<Row[]> =>
    (await pool.query("select * from facts where workspace_id = $1 order by valid_from, recorded_at, id", [ws])).rows;
  const factById = async (id: string): Promise<Row> => (await pool.query("select * from facts where id = $1", [id])).rows[0];
  const activeFor = async (ws: string, predicate: string): Promise<Row[]> =>
    (await facts(ws)).filter((f) => f.predicate === predicate && f.retired_at === null);
  const aiAssert = async (ws: string, subjectId: string, predicate: string, object: string, validFrom: Date) => {
    const input: FactInput = {
      subjectType: "contacts",
      subjectId,
      predicate,
      object,
      source: "ai",
      evidenceId: await evidence(ws, subjectId),
      validFrom,
    };
    return pgMemoryStore(pool).assertFact(ws, input, system);
  };
  const codeOf = async (p: Promise<unknown>) => {
    try {
      await p;
      return undefined;
    } catch (e) {
      return e instanceof MemoryError ? e.code : (e as { code?: string }).code;
    }
  };
  const asApp = async (ws: string | null, sql: string, params: unknown[] = []) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role mycrm_app");
      if (ws) await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
      await c.query("select set_config('app.actor_kind', 'person', true)");
      await c.query("select set_config('app.actor_id', $1, true)", [randomUUID()]);
      return { rows: (await c.query(sql, params)).rows as Row[] };
    } catch (e) {
      return { rows: [] as Row[], code: (e as { code?: string }).code };
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  };

  const waiters = async (key: string) =>
    Number(
      (
        await pool.query(
          `with k as (select hashtextextended($1, 0) as v)
           select count(*)::int as n from pg_locks, k
           where locktype = 'advisory' and not granted
             and classid::bigint = ((k.v >> 32) & 4294967295) and objid::bigint = (k.v & 4294967295)`,
          [key],
        )
      ).rows[0].n,
    );
  const until = async (fn: () => Promise<boolean>) => {
    for (let i = 0; i < 200; i++) {
      if (await fn()) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error("timed out waiting for lock queue");
  };
  // holds the subject+predicate lock, starts each starter in order (each queues behind the lock), then releases
  const inLockOrder = async (key: string, starters: (() => Promise<unknown>)[]) => {
    const holder = await pool.connect();
    const running: Promise<PromiseSettledResult<unknown>>[] = [];
    try {
      await holder.query("begin");
      await holder.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [key]);
      let expected = 0;
      for (const start of starters) {
        running.push(
          Promise.resolve()
            .then(start)
            .then(
              (value) => ({ status: "fulfilled", value }) as const,
              (reason) => ({ status: "rejected", reason }) as const,
            ),
        );
        expected += 1;
        await until(async () => (await waiters(key)) >= expected);
      }
    } finally {
      await holder.query("commit").catch(() => undefined);
      holder.release();
    }
    return Promise.all(running);
  };

  it("MEM-70 the column, its checks and its grant exist", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const oldRetired = await seedRetired(ws, c, "city", "Oslo", new Date(Date.now() - HOUR), null);
    const oldActive = await seedActive(ws, c, "phone", "111");

    const col = (
      await pool.query(
        "select data_type, is_nullable from information_schema.columns where table_name = 'facts' and column_name = 'retired_by'",
      )
    ).rows[0];
    expect(col).toEqual({ data_type: "text", is_nullable: "YES" });
    const checks = (
      await pool.query(
        "select pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'public.facts'::regclass and contype = 'c'",
      )
    ).rows.map((r) => String(r.def));
    expect(checks.some((d) => d.includes("retired_by") && d.includes("person") && d.includes("ai"))).toBe(true);
    expect(checks.some((d) => d.includes("retired_by") && d.includes("retired_at"))).toBe(true);
    expect((await factById(oldRetired)).retired_by).toBeNull();
    expect((await factById(oldActive)).retired_by).toBeNull();

    const ok = await asApp(ws, "update facts set retired_by = 'person' where id = $1", [oldRetired]);
    expect(ok.code).toBeUndefined();
    // each statement above ran in a rolled-back transaction, so apply it for real before reading back
    await pool.query("update facts set retired_by = 'person' where id = $1", [oldRetired]);
    expect((await factById(oldRetired)).retired_by).toBe("person");
    expect((await asApp(ws, "update facts set retired_by = 'robot' where id = $1", [oldRetired])).code).toBe("23514");
    expect((await asApp(ws, "update facts set retired_by = 'person' where id = $1", [oldActive])).code).toBe("23514");
    expect((await asApp(ws, "update facts set object = 'x' where id = $1", [oldRetired])).code).toBe("42501");
  });

  it("MEM-71 person retire and person correction record person, AI replacement records ai", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const a = await seedActive(ws, c, "stage", "Lead");
    const b = await seedActive(ws, c, "phone", "111");
    const d = await seedActive(ws, c, "city", "Oslo");
    const store = pgMemoryStore(pool);
    const m = person();

    await store.retireFact(ws, a, m);
    const corrected = await store.correctFact(ws, b, "222", m);
    const replaced = await aiAssert(ws, c, "city", "Bergen", new Date());

    expect((await factById(a)).retired_by).toBe("person");
    expect((await factById(b)).retired_by).toBe("person");
    expect((await factById(d)).retired_by).toBe("ai");
    expect((await factById(corrected.fact.id)).retired_by).toBeNull();
    expect((await factById(replaced.fact.id)).retired_by).toBeNull();
  });

  it("MEM-72 the same fact after a person retire is skipped", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const id = await seedActive(ws, c, "stage", "Lead");
    await pgMemoryStore(pool).retireFact(ws, id, person());
    const before = (await facts(ws)).length;
    const earlier = new Date(Date.now() - HOUR);

    const res = await aiAssert(ws, c, "stage", " Lead ", earlier);

    expect(res.outcome).toBe("skipped_retired");
    expect((await facts(ws)).length).toBe(before);
    expect(await activeFor(ws, "stage")).toHaveLength(0);
  });

  it("MEM-72 the object a person replaced stays gone but a new object is accepted", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const earlier = new Date(Date.now() - HOUR);
    const intern = await seedActive(ws, c, "title", "Intern");
    const store = pgMemoryStore(pool);
    const m = person();
    const corrected = await store.correctFact(ws, intern, "CEO", m);
    await store.retireFact(ws, corrected.fact.id, m);
    const before = (await facts(ws)).length;

    const internRes = await aiAssert(ws, c, "title", "Intern", earlier);
    const ceoRes = await aiAssert(ws, c, "title", "CEO", earlier);
    expect(internRes.outcome).toBe("skipped_retired");
    expect(ceoRes.outcome).toBe("skipped_retired");
    expect((await facts(ws)).length).toBe(before);

    const founder = await aiAssert(ws, c, "title", "Founder", earlier);
    expect(founder.outcome).toBe("created");
    const active = await activeFor(ws, "title");
    expect(active.map((f) => [f.object, f.source])).toEqual([["Founder", "ai"]]);
  });

  it("MEM-73 evidence after the retire creates the fact, evidence at the same instant does not", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    // whole milliseconds, so the JS Date equals the stored instant exactly
    const t = new Date(Math.floor((Date.now() - HOUR) / 1000) * 1000);
    const retiredId = await seedRetired(ws, c, "stage", "Lead", t, "person");

    const same = await aiAssert(ws, c, "stage", "Lead", t);
    expect(same.outcome).toBe("skipped_retired");
    expect(await activeFor(ws, "stage")).toHaveLength(0);

    const later = await aiAssert(ws, c, "stage", "Lead", new Date(t.getTime() + 1000)); // T + 1 s
    expect(later.outcome).toBe("created");
    expect(later.fact.source).toBe("ai");
    expect(await activeFor(ws, "stage")).toHaveLength(1);
    expect((await factById(retiredId)).retired_by).toBe("person");
  });

  it("MEM-74 AI-retired and legacy-retired rows do not block", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const t = new Date(Date.now() - HOUR);
    await seedRetired(ws, c, "city", "Oslo", t, "ai");
    await seedRetired(ws, c, "phone", "111", t, null);
    await seedRetired(ws, c, "stage", "Lead", t, "person");
    const earlier = new Date(t.getTime() - 60_000); // T - 1 min

    const oslo = await aiAssert(ws, c, "city", "Oslo", earlier);
    const phone = await aiAssert(ws, c, "phone", "111", earlier);
    const lead = await pgMemoryStore(pool).assertFact(
      ws,
      { subjectType: "contacts", subjectId: c, predicate: "stage", object: "Lead", source: "person", validFrom: earlier },
      person(),
    );

    expect(oslo.outcome).toBe("created");
    expect(phone.outcome).toBe("created");
    expect(lead.outcome).toBe("created");
    expect(lead.fact.source).toBe("person");
    expect(await activeFor(ws, "stage")).toHaveLength(1);
    expect(await activeFor(ws, "city")).toHaveLength(1);
    expect(await activeFor(ws, "phone")).toHaveLength(1);
  });

  it("MEM-76 a retire that takes the lock first makes the concurrent AI assert skip", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const id = await seedActive(ws, c, "stage", "Lead");
    const store = pgMemoryStore(pool);
    const input: FactInput = {
      subjectType: "contacts",
      subjectId: c,
      predicate: "stage",
      object: "Lead",
      source: "ai",
      evidenceId: await evidence(ws, c),
      validFrom: new Date(Date.now() - HOUR),
    };

    const [retired, asserted] = await inLockOrder(`${ws}:contacts:${c}:stage`, [
      () => store.retireFact(ws, id, person()),
      () => store.assertFact(ws, input, system),
    ]);

    expect(retired?.status).toBe("fulfilled");
    expect(asserted?.status).toBe("fulfilled");
    expect(asserted?.status === "fulfilled" ? (asserted.value as { outcome: string }).outcome : undefined).toBe("skipped_retired");
    expect(await activeFor(ws, "stage")).toHaveLength(0);
    expect((await factById(id)).retired_by).toBe("person");
  });

  it("MEM-77 a database failure writes nothing and another workspace does not block", async () => {
    const wsA = await newWorkspace();
    const wsB = await newWorkspace();
    const c = await contact(wsA);
    const c2 = await contact(wsB);
    const t = new Date(Date.now() - HOUR);
    await seedRetired(wsA, c, "stage", "Lead", t, "person");
    const earlier = new Date(t.getTime() - 60_000);
    const evA = await evidence(wsA, c);
    const rowsBefore = (await facts(wsA)).length;

    // the first select that reads retired_by fails; everything else reaches the real database
    let failed = false;
    const flaky = new Proxy(pool, {
      get(target, prop) {
        if (prop !== "connect") {
          const v = Reflect.get(target, prop) as unknown;
          return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
        }
        return async () => {
          const client = await target.connect();
          return new Proxy(client, {
            get(ct, cp) {
              if (cp === "query") {
                return (text: unknown, ...rest: unknown[]) => {
                  const sql = typeof text === "string" ? text : String((text as { text?: string } | undefined)?.text ?? "");
                  if (!failed && /^\s*select/i.test(sql) && sql.includes("retired_by")) {
                    failed = true;
                    return Promise.reject(Object.assign(new Error("connection lost"), { code: "57P01" }));
                  }
                  return (ct.query as (...a: unknown[]) => Promise<unknown>).apply(ct, [text, ...rest]);
                };
              }
              const v = Reflect.get(ct, cp) as unknown;
              return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(ct) : v;
            },
          });
        };
      },
    });

    const code = await codeOf(
      pgMemoryStore(flaky as unknown as pg.Pool).assertFact(
        wsA,
        { subjectType: "contacts", subjectId: c, predicate: "stage", object: "Lead", source: "ai", evidenceId: evA, validFrom: earlier },
        system,
      ),
    );
    expect(failed).toBe(true);
    expect(code).toBe("memory_unavailable");
    expect((await facts(wsA)).length).toBe(rowsBefore);
    expect(await activeFor(wsA, "stage")).toHaveLength(0);

    const other = await aiAssert(wsB, c2, "stage", "Lead", earlier);
    expect(other.outcome).toBe("created");

    const blind = await asApp(null, "select * from facts where retired_at is not null");
    expect(blind.code).toBeUndefined();
    expect(blind.rows).toHaveLength(0);
  });
});
