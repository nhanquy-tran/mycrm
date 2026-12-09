import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type { Actor } from "@mycrm/shared";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pgMemoryStore, type FactInput } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

type Row = Record<string, unknown>;

describe.skipIf(!enabled)("memory facts store (database)", () => {
  let pool: pg.Pool;
  const person = (): Actor => ({ kind: "person", id: randomUUID() });

  beforeAll(() => {
    pool = createPool(url as string);
  });
  afterAll(async () => {
    await pool?.end();
  });

  const newWorkspace = async () => {
    const ws = randomUUID();
    await pool.query("insert into workspaces (id, name) values ($1, 'Memory')", [ws]);
    return ws;
  };
  const contact = async (ws: string) =>
    String((await pool.query("insert into contacts (workspace_id, first_name) values ($1, 'Ada') returning id", [ws])).rows[0].id);
  const deal = async (ws: string) =>
    String((await pool.query("insert into deals (workspace_id, name) values ($1, 'Deal') returning id", [ws])).rows[0].id);
  const evidence = async (ws: string, table: string, recordId: string) =>
    String(
      (
        await pool.query(
          `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
           values ($1, $2, $3, 'email', 'v', 'message', 'm1', 'q', 'test-model', 'extract', 0.8) returning id`,
          [ws, table, recordId],
        )
      ).rows[0].id,
    );
  const facts = async (ws: string, subjectId?: string): Promise<Row[]> =>
    (
      await pool.query(
        "select * from facts where workspace_id = $1 and ($2::uuid is null or subject_id = $2) order by valid_from, id",
        [ws, subjectId ?? null],
      )
    ).rows;
  const factCount = async (ws: string) => (await facts(ws)).length;
  const codeOf = async (p: Promise<unknown>) => {
    try {
      await p;
      return undefined;
    } catch (e) {
      return (e as { code?: string }).code;
    }
  };
  const input = (subjectId: string, over: Partial<FactInput> = {}): FactInput => ({
    subjectType: "contacts",
    subjectId,
    predicate: "stage",
    object: "Lead",
    source: "person",
    ...over,
  });

  // runs sql as mycrm_app in one rolled-back transaction; ws null leaves the tenant unset
  const asApp = async (ws: string | null, sql: string, params: unknown[] = [], actor = true) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role mycrm_app");
      if (ws) await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
      if (actor) {
        await c.query("select set_config('app.actor_kind', 'person', true)");
        await c.query("select set_config('app.actor_id', $1, true)", [randomUUID()]);
      }
      return { rows: (await c.query(sql, params)).rows as Row[] };
    } catch (e) {
      return { rows: [] as Row[], code: (e as { code?: string }).code };
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  };

  it("MEM-01 migration creates the table with forced RLS, column grants and the audit trigger", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const cat = (
      await pool.query(
        "select relrowsecurity as rls, relforcerowsecurity as forced from pg_class where oid = 'public.facts'::regclass",
      )
    ).rows[0];
    expect(cat).toEqual({ rls: true, forced: true });
    const trig = await pool.query(
      "select 1 from pg_trigger where tgrelid = 'public.facts'::regclass and tgname not like 'RI_%' and pg_get_triggerdef(oid) ilike '%audit_row_change%'",
    );
    expect(trig.rowCount).toBeGreaterThan(0);
    const idx = await pool.query(
      "select indexdef from pg_indexes where tablename = 'facts' and indexdef ilike '%unique%' and indexdef ilike '%retired_at is null%'",
    );
    expect(idx.rowCount).toBeGreaterThan(0);

    // an ai fact without evidence violates a check (23514); owner insert bypasses RLS and grants
    const ai = await codeOf(
      pool.query(
        "insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, source) values ($1, 'contacts', $2, 'p', 'o', now(), 'ai')",
        [ws, c],
      ),
    );
    expect(ai).toBe("23514");

    await pool.query(
      "insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, source) values ($1, 'contacts', $2, 'p', 'o', now(), 'person')",
      [ws, c],
    );
    const upd = await asApp(ws, "update facts set object = 'x' where workspace_id = $1", [ws]);
    expect(upd.code).toBe("42501");
    const del = await asApp(ws, "delete from facts where workspace_id = $1", [ws]);
    expect(del.code).toBe("42501");
    const ok = await asApp(ws, "update facts set valid_to = now(), retired_at = now() where workspace_id = $1", [ws]);
    expect(ok.code).toBeUndefined();
  });

  it("MEM-02 a valid fact is stored active with its valid time and source", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const e = await evidence(ws, "contacts", c);
    const store = pgMemoryStore(pool);
    const a = await store.assertFact(
      ws,
      input(c, { predicate: "  Job Title ", object: " Buyer ", source: "ai", evidenceId: e }),
      { kind: "agent", id: randomUUID() },
    );
    expect(a.fact).toMatchObject({
      predicate: "job title",
      object: "Buyer",
      source: "ai",
      evidenceId: e,
      validTo: null,
      retiredAt: null,
    });
    expect(a.fact.recordedAt).toBeTruthy();
    const p = await store.assertFact(ws, input(c, { predicate: "phone", object: "111" }), person());
    expect(p.fact).toMatchObject({ source: "person", evidenceId: null, validTo: null, retiredAt: null });
    expect(await factCount(ws)).toBe(2);
  });

  it("MEM-02 invalid input is refused and nothing is written", async () => {
    const ws = await newWorkspace();
    const other = await newWorkspace();
    const c = await contact(ws);
    const d = await contact(ws);
    const bc = await contact(other);
    const evOther = await evidence(other, "contacts", bc);
    const evD = await evidence(ws, "contacts", d);
    const store = pgMemoryStore(pool);
    const soon = new Date(Date.now() + 2 * 60_000); // now + 2 minutes is beyond the 1-minute tolerance
    const cases: [Partial<FactInput>, string][] = [
      [{ predicate: "" }, "invalid_fact"],
      [{ object: "   " }, "invalid_fact"],
      [{ source: "ai" }, "evidence_required"],
      [{ source: "ai", evidenceId: evOther }, "evidence_required"],
      [{ source: "ai", evidenceId: evD }, "evidence_required"],
      [{ subjectId: randomUUID() }, "subject_not_found"],
      [{ subjectType: "tasks" }, "invalid_fact"],
      [{ validFrom: soon }, "invalid_fact"],
    ];
    for (const [over, code] of cases) {
      await expect(store.assertFact(ws, input(c, over), person())).rejects.toMatchObject({ code });
    }
    expect(await factCount(ws)).toBe(0);
  });

  it("MEM-03 a different object retires the old fact and nothing is deleted", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const store = pgMemoryStore(pool);
    await store.assertFact(ws, input(c, { validFrom: "2024-01-01T00:00:00Z" }), person());
    await store.assertFact(ws, input(c, { object: "Customer", validFrom: "2024-03-01T00:00:00Z" }), person());
    const rows = await facts(ws, c);
    expect(rows).toHaveLength(2);
    const [lead, customer] = rows;
    expect(lead?.object).toBe("Lead");
    expect(new Date(lead?.valid_to as string).toISOString()).toBe("2024-03-01T00:00:00.000Z");
    expect(lead?.retired_at).not.toBeNull();
    expect(customer?.object).toBe("Customer");
    expect(customer?.retired_at).toBeNull();
    expect(rows.filter((r) => r.retired_at === null)).toHaveLength(1);
  });

  it("MEM-03 the same object is idempotent and a backdated fact is refused", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const store = pgMemoryStore(pool);
    const first = await store.assertFact(ws, input(c, { validFrom: "2024-02-01T00:00:00Z" }), person());
    const again = await store.assertFact(ws, input(c, { validFrom: "2024-02-01T00:00:00Z" }), person());
    expect(again.outcome).toBe("unchanged");
    expect(again.fact.id).toBe(first.fact.id);
    expect(await factCount(ws)).toBe(1);
    await expect(
      store.assertFact(ws, input(c, { object: "Won", validFrom: "2024-01-01T00:00:00Z" }), person()),
    ).rejects.toMatchObject({ code: "valid_from_before_current" });
    const rows = await facts(ws, c);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.retired_at).toBeNull();
  });

  it("MEM-04 the as-of date picks the fact that was true then", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const store = pgMemoryStore(pool);
    await store.assertFact(ws, input(c, { validFrom: "2024-01-01T00:00:00Z" }), person());
    await store.assertFact(ws, input(c, { object: "Customer", validFrom: "2024-03-01T00:00:00Z" }), person());
    const at = (asOf: string) => store.listFactsAsOf(ws, { subjectType: "contacts", subjectId: c, asOf });
    expect((await at("2024-02-01T00:00:00Z")).map((f) => f.object)).toEqual(["Lead"]);
    expect((await at("2024-04-01T00:00:00Z")).map((f) => f.object)).toEqual(["Customer"]);
    expect(await at("2023-12-31T00:00:00Z")).toEqual([]);
    await expect(at("not-a-date")).rejects.toMatchObject({ code: "invalid_as_of" });
  });

  it("MEM-05 AI cannot retire a person fact, a person retires an AI fact", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const e = await evidence(ws, "contacts", c);
    const store = pgMemoryStore(pool);
    const agent: Actor = { kind: "agent", id: randomUUID() };
    await store.assertFact(ws, input(c, { predicate: "title", object: "Owner", validFrom: "2024-01-01T00:00:00Z" }), person());
    await store.assertFact(ws, input(c, { predicate: "phone", object: "111", source: "ai", evidenceId: e, validFrom: "2024-01-01T00:00:00Z" }), agent);
    const before = await factCount(ws);
    const kept = await store.assertFact(ws, input(c, { predicate: "title", object: "CEO", source: "ai", evidenceId: e }), agent);
    expect(kept.outcome).toBe("kept_person");
    expect(kept.fact.object).toBe("Owner");
    expect(await factCount(ws)).toBe(before);
    await store.assertFact(ws, input(c, { predicate: "phone", object: "222", validFrom: "2024-06-01T00:00:00Z" }), person());
    const phones = (await facts(ws, c)).filter((r) => r.predicate === "phone");
    expect(phones.map((r) => [r.object, r.source, r.retired_at === null])).toEqual([
      ["111", "ai", false],
      ["222", "person", true],
    ]);
  });

  it("MEM-06 two concurrent asserts for the same subject and predicate leave one active fact", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const store = pgMemoryStore(pool);
    const results = await Promise.allSettled([
      store.assertFact(ws, input(c, { object: "Lead" }), person()),
      store.assertFact(ws, input(c, { object: "Customer" }), person()),
    ]);
    // a later valid_from may legitimately refuse the loser; an unmapped error never
    for (const r of results) {
      if (r.status === "rejected") {
        expect(["valid_from_before_current", "conflict"]).toContain((r.reason as { code?: string }).code);
      }
    }
    const rows = await facts(ws, c);
    const active = rows.filter((r) => r.retired_at === null);
    expect(active).toHaveLength(1);
    const retired = rows.filter((r) => r.retired_at !== null);
    expect(retired.length).toBe(rows.length - 1);
    for (const r of retired) expect(new Date(r.valid_to as string).getTime()).toBe(new Date(active[0]?.valid_from as string).getTime());
  });

  it("MEM-07 deleting a deal removes its facts only and is audited", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const d1 = await deal(a);
    const d2 = await deal(a);
    const store = pgMemoryStore(pool);
    const actor = person();
    const dealFact = (id: string, over: Partial<FactInput> = {}) =>
      store.assertFact(a, input(id, { subjectType: "deals", predicate: "next step", object: "SECRETOBJECT", ...over }), actor);
    await dealFact(d1, { validFrom: "2024-01-01T00:00:00Z" });
    await dealFact(d1, { object: "SECRETOBJECT2", validFrom: "2024-02-01T00:00:00Z" });
    await dealFact(d2);
    // a workspace B fact whose subject id equals d1, written by the owner (no such deal exists in B)
    await pool.query(
      "insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, source) values ($1, 'deals', $2, 'next step', 'b', now(), 'person')",
      [b, d1],
    );
    const auditBefore = Number(
      (await pool.query("select count(*)::int as n from audit_events where workspace_id = $1 and table_name = 'facts' and operation = 'delete'", [a])).rows[0].n,
    );
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role mycrm_app");
      await c.query("select set_config('app.workspace_id', $1, true)", [a]);
      await c.query("select set_config('app.actor_kind', 'person', true)");
      await c.query("select set_config('app.actor_id', $1, true)", [actor.id]);
      await c.query("delete from deals where id = $1", [d1]);
      await c.query("commit");
    } finally {
      c.release();
    }
    expect(await facts(a, d1)).toHaveLength(0);
    expect(await facts(a, d2)).toHaveLength(1);
    expect(await facts(b, d1)).toHaveLength(1);
    const audit = (
      await pool.query(
        "select actor_kind, actor_id, changed_columns::text as cols from audit_events where workspace_id = $1 and table_name = 'facts' and operation = 'delete'",
        [a],
      )
    ).rows;
    expect(audit.length - auditBefore).toBe(2);
    expect(JSON.stringify(audit)).not.toContain("SECRETOBJECT");
    expect(audit.every((r) => r.actor_kind === "person" && r.actor_id === actor.id)).toBe(true);
    const fn = (
      await pool.query(
        "select prosecdef, proconfig::text as cfg from pg_proc where proname = 'memory_delete_for_subject' and pronamespace = 'public'::regnamespace",
      )
    ).rows[0];
    expect(fn.prosecdef).toBe(true);
    expect(fn.cfg).toContain("search_path=");
    expect(fn.cfg).not.toContain("public");
  });

  it("MEM-07 an owner without RLS bypass makes the record delete fail", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    await pool.query(
      "insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, source) values ($1, 'contacts', $2, 'p', 'o', now(), 'person')",
      [ws, c],
    );
    const client = await pool.connect();
    try {
      await client.query("begin");
      const role = "nobypass_" + randomUUID().replace(/-/g, "").slice(0, 12);
      await client.query(`create role ${role} nosuperuser nobypassrls`);
      await client.query(`alter function public.memory_delete_for_subject() owner to ${role}`);
      await client.query("savepoint s");
      let code: string | undefined;
      try {
        await client.query("delete from contacts where id = $1", [c]);
      } catch (e) {
        code = (e as { code?: string }).code;
      }
      expect(code).toBe("42501");
      await client.query("rollback to savepoint s");
    } finally {
      await client.query("rollback").catch(() => undefined);
      client.release();
    }
    expect(await facts(ws, c)).toHaveLength(1);
    expect((await pool.query("select 1 from contacts where id = $1", [c])).rowCount).toBe(1);
  });

  it("MEM-08 another workspace and no tenant see and change nothing", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const c = await contact(a);
    const store = pgMemoryStore(pool);
    const first = await store.assertFact(a, input(c), person());
    expect(await store.listFactsAsOf(b, { subjectType: "contacts", subjectId: c, asOf: new Date() })).toEqual([]);
    await expect(store.assertFact(b, input(c, { object: "Hacked" }), person())).rejects.toMatchObject({ code: "subject_not_found" });
    expect((await asApp(null, "select * from facts")).rows).toEqual([]);
    const ins = await asApp(
      null,
      "insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, source) values ($1, 'contacts', $2, 'p', 'o', now(), 'person')",
      [a, c],
    );
    expect(ins.code).toBe("42501");
    const rows = await facts(a, c);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: first.fact.id, object: "Lead", retired_at: null });
  });

  it("MEM-09 a failure while inserting the new fact keeps the old fact active", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const store = pgMemoryStore(pool);
    await store.assertFact(ws, input(c, { validFrom: "2024-01-01T00:00:00Z" }), person());
    const name = "mem09_" + randomUUID().replace(/-/g, "").slice(0, 10);
    await pool.query(
      `create function public.${name}() returns trigger language plpgsql as $$ begin raise exception 'injected failure'; end $$`,
    );
    await pool.query(
      `create trigger ${name} before insert on facts for each row when (new.workspace_id = '${ws}') execute function public.${name}()`,
    );
    let first: unknown;
    try {
      first = await store.assertFact(ws, input(c, { object: "Customer", validFrom: "2024-03-01T00:00:00Z" }), person()).catch((e: unknown) => e);
    } finally {
      await pool.query(`drop trigger ${name} on facts`);
      await pool.query(`drop function public.${name}()`);
    }
    expect(first).toMatchObject({ code: "memory_unavailable" });
    expect((first as Error).message).not.toContain("Customer");
    const noActor = await store
      .assertFact(ws, input(c, { object: "Customer", validFrom: "2024-03-01T00:00:00Z" }), undefined as unknown as Actor)
      .catch((e: unknown) => e);
    expect(noActor).toMatchObject({ code: "memory_unavailable" });
    expect((noActor as Error).message).not.toContain("Customer");
    const rows = await facts(ws, c);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ object: "Lead", valid_to: null, retired_at: null });
  });
});
