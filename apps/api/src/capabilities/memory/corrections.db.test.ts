import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type { Actor } from "@mycrm/shared";
import { Hono } from "hono";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppEnv } from "../../app";
import { sessionAndRole } from "../workspaces";
import { factCorrectionRoutes, pgMemoryStore } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

type Row = Record<string, unknown>;

describe.skipIf(!enabled)("memory corrections (database)", () => {
  let pool: pg.Pool;
  const person = (): Actor => ({ kind: "person", id: randomUUID() });
  const agent = (): Actor => ({ kind: "agent", id: randomUUID() });

  beforeAll(() => {
    pool = createPool(url as string);
  });
  afterAll(async () => {
    await pool?.end();
  });

  const newWorkspace = async () => {
    const ws = randomUUID();
    await pool.query("insert into workspaces (id, name) values ($1, 'Corrections')", [ws]);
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
  // inserts as the owner; an ai fact gets evidence, a person fact none; offsetSeconds moves valid_from
  const seed = async (ws: string, subjectId: string, predicate: string, object: string, source: "ai" | "person", offsetSeconds = 0) => {
    const ev = source === "ai" ? await evidence(ws, subjectId) : null;
    return String(
      (
        await pool.query(
          `insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, source, evidence_id)
           values ($1, 'contacts', $2, $3, $4, now() + ($5 || ' seconds')::interval, $6, $7) returning id`,
          [ws, subjectId, predicate, object, String(offsetSeconds), source, ev],
        )
      ).rows[0].id,
    );
  };
  const facts = async (ws: string): Promise<Row[]> =>
    (await pool.query("select * from facts where workspace_id = $1 order by valid_from, recorded_at, id", [ws])).rows;
  const factById = async (id: string): Promise<Row> => (await pool.query("select * from facts where id = $1", [id])).rows[0];
  const active = async (ws: string, predicate: string): Promise<Row[]> =>
    (await facts(ws)).filter((f) => f.predicate === predicate && f.retired_at === null);
  const codeOf = async (p: Promise<unknown>) => {
    try {
      await p;
      return undefined;
    } catch (e) {
      return (e as { code?: string }).code;
    }
  };

  // lock key as the store builds it; classid/objid are the two halves of the 64-bit key in pg_locks
  const lockKey = (ws: string, subjectId: string, predicate: string) => `${ws}:contacts:${subjectId}:${predicate}`;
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
  // holds the subject+predicate lock, runs the starters in order (each one queues behind the lock), then releases
  const inLockOrder = async (key: string, starters: (() => Promise<unknown>)[]) => {
    const holder = await pool.connect();
    const running: Promise<PromiseSettledResult<unknown>>[] = [];
    try {
      await holder.query("begin");
      await holder.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [key]);
      let expected = 0;
      for (const start of starters) {
        running.push(Promise.resolve().then(start).then(
          (value) => ({ status: "fulfilled", value }) as const,
          (reason) => ({ status: "rejected", reason }) as const,
        ));
        expected += 1;
        await until(async () => (await waiters(key)) >= expected);
      }
    } finally {
      await holder.query("commit").catch(() => undefined);
      holder.release();
    }
    return Promise.all(running);
  };

  it("MEM-30 correcting an AI fact retires it and stores a person fact", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const old = await seed(ws, c, "phone", "111", "ai");
    const m = person();
    const store = pgMemoryStore(pool);
    const auditBefore = Number(
      (await pool.query("select count(*)::int as n from audit_events where workspace_id = $1 and table_name = 'facts' and actor_id = $2", [ws, m.id])).rows[0].n,
    );

    const res = await store.correctFact(ws, old, " 222 ", m);

    expect(res.outcome).toBe("retired_previous");
    expect(res.fact).toMatchObject({ object: "222", source: "person", evidenceId: null, predicate: "phone", retiredAt: null });
    const oldRow = await factById(old);
    expect(oldRow.valid_to).not.toBeNull();
    expect(oldRow.retired_at).not.toBeNull();
    expect(oldRow.object).toBe("111");
    expect(await active(ws, "phone")).toHaveLength(1);
    const audit = (
      await pool.query(
        "select operation from audit_events where workspace_id = $1 and table_name = 'facts' and actor_kind = 'person' and actor_id = $2",
        [ws, m.id],
      )
    ).rows.map((r) => r.operation as string);
    expect(audit.length - auditBefore).toBe(2);
    expect([...audit].sort()).toEqual(["insert", "update"]);
  });

  it("MEM-30 correcting a person fact keeps history and the same object changes nothing", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const owner = await seed(ws, c, "title", "Owner", "person");
    const store = pgMemoryStore(pool);

    const first = await store.correctFact(ws, owner, "CEO", person());
    expect(first.fact).toMatchObject({ object: "CEO", source: "person" });
    expect((await factById(owner)).retired_at).not.toBeNull();
    expect(await facts(ws)).toHaveLength(2);

    const again = await store.correctFact(ws, first.fact.id, "CEO", person());
    expect(again.outcome).toBe("unchanged");
    expect(again.fact.id).toBe(first.fact.id);
    expect(await facts(ws)).toHaveLength(2);
  });

  it("MEM-30 a fact dated in the future is still corrected", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const lead = await seed(ws, c, "stage", "Lead", "ai", 30); // valid_from = now + 30 s, inside the 60 s tolerance
    const store = pgMemoryStore(pool);

    const res = await store.correctFact(ws, lead, "Customer", person());

    const leadRow = await factById(lead);
    const newRow = await factById(res.fact.id);
    expect(new Date(newRow.valid_from as Date).getTime()).toBe(new Date(leadRow.valid_to as Date).getTime());
    expect(new Date(leadRow.valid_to as Date).getTime()).toBeGreaterThanOrEqual(new Date(leadRow.valid_from as Date).getTime());
    expect(res.fact.object).toBe("Customer");
  });

  it("MEM-31 retiring a fact leaves no active fact and keeps the row", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const lead = await seed(ws, c, "stage", "Lead", "ai", -60);
    const store = pgMemoryStore(pool);

    const retired = await store.retireFact(ws, lead, person());

    expect(retired.retiredAt).not.toBeNull();
    expect(retired.validTo).not.toBeNull();
    expect(await active(ws, "stage")).toHaveLength(0);
    expect(await facts(ws)).toHaveLength(1);
    const after = new Date(Date.now() + 1000);
    const before = new Date(Date.now() - 30_000);
    expect(await store.listFactsAsOf(ws, { subjectType: "contacts", subjectId: c, asOf: after })).toHaveLength(0);
    const earlier = await store.listFactsAsOf(ws, { subjectType: "contacts", subjectId: c, asOf: before });
    expect(earlier.map((f) => f.object)).toEqual(["Lead"]);
    await expect(store.retireFact(ws, lead, person())).rejects.toMatchObject({ code: "fact_not_active" });
  });

  it("MEM-31 two concurrent retires change the fact once", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const lead = await seed(ws, c, "stage", "Lead", "person", -60);
    const store = pgMemoryStore(pool);

    const results = await Promise.allSettled([store.retireFact(ws, lead, person()), store.retireFact(ws, lead, person())]);

    const ok = results.filter((r) => r.status === "fulfilled");
    const refused = results.filter((r) => r.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(refused).toHaveLength(1);
    expect((refused[0] as PromiseRejectedResult).reason).toMatchObject({ code: "fact_not_active" });
    const updates = await pool.query(
      "select count(*)::int as n from audit_events where workspace_id = $1 and table_name = 'facts' and operation = 'update' and row_id = $2",
      [ws, lead],
    );
    expect(Number(updates.rows[0].n)).toBe(1);
  });

  it("MEM-32 a later AI fact does not retire a corrected fact but another person does", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const start = await seed(ws, c, "title", "Owner", "ai", -60);
    const store = pgMemoryStore(pool);
    const m = await store.correctFact(ws, start, "CEO", person());
    const ev = await evidence(ws, c);

    const ai = await store.assertFact(
      ws,
      { subjectType: "contacts", subjectId: c, predicate: "title", object: "Intern", source: "ai", evidenceId: ev },
      agent(),
    );
    expect(ai.outcome).toBe("kept_person");
    expect(ai.fact.id).toBe(m.fact.id);
    const rowsAfterAi = (await facts(ws)).length;
    expect(rowsAfterAi).toBe(2);

    const n = await store.correctFact(ws, m.fact.id, "Founder", person());
    expect(n.fact).toMatchObject({ object: "Founder", source: "person" });
    expect((await factById(m.fact.id)).retired_at).not.toBeNull();
    expect(await active(ws, "title")).toHaveLength(1);
  });

  it("MEM-32 a correction that runs before a concurrent AI assert keeps the person fact", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const phone = await seed(ws, c, "phone", "111", "ai", -60);
    const ev = await evidence(ws, c);
    const store = pgMemoryStore(pool);

    const [correction, ai] = await inLockOrder(lockKey(ws, c, "phone"), [
      () => store.correctFact(ws, phone, "222", person()),
      () =>
        store.assertFact(
          ws,
          { subjectType: "contacts", subjectId: c, predicate: "phone", object: "333", source: "ai", evidenceId: ev },
          agent(),
        ),
    ]);

    expect(correction?.status).toBe("fulfilled");
    expect(ai?.status).toBe("fulfilled");
    expect((ai as PromiseFulfilledResult<{ outcome: string }>).value.outcome).toBe("kept_person");
    const act = await active(ws, "phone");
    expect(act).toHaveLength(1);
    expect(act[0]).toMatchObject({ source: "person", object: "222" });
    expect(await facts(ws)).toHaveLength(2);
  });

  it("MEM-32 an AI assert that runs before a concurrent correction makes the correction answer 409", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const phone = await seed(ws, c, "phone", "111", "ai", -60);
    const ev = await evidence(ws, c);
    const store = pgMemoryStore(pool);

    const [ai, correction] = await inLockOrder(lockKey(ws, c, "phone"), [
      () =>
        store.assertFact(
          ws,
          { subjectType: "contacts", subjectId: c, predicate: "phone", object: "333", source: "ai", evidenceId: ev },
          agent(),
        ),
      () => store.correctFact(ws, phone, "222", person()),
    ]);

    expect(ai?.status).toBe("fulfilled");
    expect(correction?.status).toBe("rejected");
    expect((correction as PromiseRejectedResult).reason).toMatchObject({ code: "fact_not_active" });
    const act = await active(ws, "phone");
    expect(act).toHaveLength(1);
    expect(act[0]).toMatchObject({ source: "ai", object: "333" });
    expect((await facts(ws)).map((f) => f.object).sort()).toEqual(["111", "333"]);
  });

  it("MEM-33 each refusal has its status and changes nothing", async () => {
    const ws = await newWorkspace();
    const other = await newWorkspace();
    const c = await contact(ws);
    const oc = await contact(other);
    const retired = await seed(ws, c, "stage", "Lead", "person", -60);
    const foreign = await seed(other, oc, "stage", "Lead", "person", -60);
    const store = pgMemoryStore(pool);
    await store.retireFact(ws, retired, person());
    const before = JSON.stringify([await facts(ws), await facts(other)]);

    await expect(store.correctFact(ws, retired, "Customer", person())).rejects.toMatchObject({ code: "fact_not_active" });
    await expect(store.retireFact(ws, retired, person())).rejects.toMatchObject({ code: "fact_not_active" });
    await expect(store.correctFact(ws, foreign, "Customer", person())).rejects.toMatchObject({ code: "fact_not_found" });
    await expect(store.retireFact(ws, randomUUID(), person())).rejects.toMatchObject({ code: "fact_not_found" });

    expect(JSON.stringify([await facts(ws), await facts(other)])).toBe(before);
  });

  it("MEM-34 another workspace and no tenant cannot correct or retire", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const c = await contact(a);
    const f = await seed(a, c, "stage", "Lead", "person", -60);
    const store = pgMemoryStore(pool);
    const before = JSON.stringify(await facts(a));

    await expect(store.correctFact(b, f, "Customer", person())).rejects.toMatchObject({ code: "fact_not_found" });
    await expect(store.retireFact(b, f, person())).rejects.toMatchObject({ code: "fact_not_found" });

    // a session with no tenant: the same statements as mycrm_app see and change nothing
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("set local role mycrm_app");
      await client.query("select set_config('app.actor_kind', 'person', true)");
      await client.query("select set_config('app.actor_id', $1, true)", [randomUUID()]);
      const seen = await client.query("select id from facts where id = $1", [f]);
      expect(seen.rowCount).toBe(0);
      const upd = await client.query("update facts set valid_to = now(), retired_at = now() where id = $1 and retired_at is null", [f]);
      expect(upd.rowCount).toBe(0);
    } finally {
      await client.query("rollback").catch(() => undefined);
      client.release();
    }

    // acting as workspace B, an insert carrying A's tenant id is refused by row level security
    const asB = await pool.connect();
    try {
      await asB.query("begin");
      await asB.query("set local role mycrm_app");
      await asB.query("select set_config('app.workspace_id', $1, true)", [b]);
      await asB.query("select set_config('app.actor_kind', 'person', true)");
      await asB.query("select set_config('app.actor_id', $1, true)", [randomUUID()]);
      const code = await codeOf(
        asB.query(
          "insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, source) values ($1, 'contacts', $2, 'stage', 'x', now(), 'person')",
          [a, c],
        ),
      );
      expect(code).toBe("42501");
    } finally {
      await asB.query("rollback").catch(() => undefined);
      asB.release();
    }

    expect(JSON.stringify(await facts(a))).toBe(before);
  });

  it("MEM-34 a database failure answers 503 and the fact stays active", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const lead = await seed(ws, c, "stage", "Lead", "person", -60);

    // the real store on the real database, except that inserting the new fact fails after the old one was retired
    const failingInsert = {
      connect: async () => {
        const client = await pool.connect();
        const query = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
        return new Proxy(client, {
          get(target, prop, receiver) {
            if (prop !== "query") return Reflect.get(target, prop, receiver) as unknown;
            return (...args: unknown[]) => {
              const sql = typeof args[0] === "string" ? args[0] : "";
              if (/insert\s+into\s+facts/i.test(sql)) return Promise.reject(new Error("connection lost"));
              return query(...args);
            };
          },
        });
      },
    } as unknown as pg.Pool;

    const secret = "s".repeat(32);
    const token = randomBytes(32).toString("base64url");
    const sig = createHmac("sha256", secret).update(`cookie:${token}`).digest("base64url");
    const sessionPool = {
      connect: async () => ({
        query: async (sql: string) =>
          sql.includes("session_lookup")
            ? { rows: [{ session_id: randomUUID(), user_id: randomUUID(), workspace_id: ws, role: "member" }] }
            : { rows: [], command: sql.trim().toLowerCase() === "commit" ? "COMMIT" : "SELECT" },
        release: () => undefined,
      }),
    } as unknown as pg.Pool;
    const app = new Hono<AppEnv>();
    app.use("*", sessionAndRole(sessionPool, { secret, ttlHours: 168, secureCookie: false }));
    app.route("/", factCorrectionRoutes(sessionPool, pgMemoryStore(failingInsert)));

    const res = await app.request(`/facts/${lead}/correct`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `mycrm_session=${token}.${sig}` },
      body: JSON.stringify({ object: "Customer" }),
    });

    expect(res.status).toBe(503);
    const text = await res.text();
    expect((JSON.parse(text) as { error?: string }).error).toBe("unavailable");
    expect(text).not.toContain("Customer");

    const row = await factById(lead);
    expect(row.object).toBe("Lead");
    expect(row.valid_to).toBeNull();
    expect(row.retired_at).toBeNull();
    expect((await active(ws, "stage")).map((f) => f.object)).toEqual(["Lead"]);
  });
});
