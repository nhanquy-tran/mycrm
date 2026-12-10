import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app";
import { removeProposalQuotes, removeProposalSourceText } from "../decisions";
import { removeQuotesForSources } from "../evidence";
import { createSession, loadSessionConfig, withAppRole, withWorkspace } from "../workspaces";
import { pgExclusionStore, type QuoteRemovers } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const codeOf = (e: unknown) => (e as { code?: string }).code;
const removers: QuoteRemovers = { evidence: removeQuotesForSources, decisions: removeProposalQuotes };
const payloadRemovers: QuoteRemovers = { evidence: removeQuotesForSources, decisions: removeProposalSourceText };
const sessionConfig =loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

// a pool whose single client runs inside the open transaction of `c`: begin, commit and rollback become savepoint calls
function insideTransaction(c: pg.PoolClient): pg.Pool {
  const client = new Proxy(c, {
    get(target, prop) {
      if (prop === "release") return () => undefined;
      if (prop === "query") {
        return async (sql: string, params?: unknown[]) => {
          const s = typeof sql === "string" ? sql.trim().toLowerCase() : "";
          if (s === "begin") return target.query("savepoint nested_tx");
          if (s === "commit") {
            await target.query("release savepoint nested_tx");
            return { command: "COMMIT" };
          }
          if (s === "rollback") return target.query("rollback to savepoint nested_tx");
          return target.query(sql, params);
        };
      }
      const v: unknown = Reflect.get(target, prop);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  return { connect: async () => client } as unknown as pg.Pool;
}

describe.skipIf(!enabled)("capture exclusions (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Exclusions')", [ws]);
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, user]);
    return { ws, user };
  };

  const seed = async (ws: string, kind: string, value: string) =>
    String(
      (await pool.query("insert into capture_exclusions (workspace_id, kind, value) values ($1, $2, $3) returning id", [ws, kind, value]))
        .rows[0].id,
    );

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.query("delete from users where id = any($1)", [users]);
    await pool.end();
  });

  it("CAP-10 another workspace and no workspace see nothing", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const ruleA = await seed(a.ws, "domain", "a-only.test");
    const ruleB = await seed(b.ws, "domain", "b-only.test");
    const actor = { kind: "person" as const, id: a.user };

    const seen = await withWorkspace(pool, a.ws, async (c) => (await c.query("select id from capture_exclusions")).rows, actor);
    expect(seen.map((r) => r.id)).toEqual([ruleA]);

    const deleted = await withWorkspace(
      pool,
      a.ws,
      async (c) => (await c.query("delete from capture_exclusions where id = $1", [ruleB])).rowCount,
      actor,
    );
    expect(deleted).toBe(0);
    expect((await pool.query("select id from capture_exclusions where id = $1", [ruleB])).rowCount).toBe(1);

    const forged = await withWorkspace(
      pool,
      a.ws,
      (c) => c.query("insert into capture_exclusions (workspace_id, kind, value) values ($1, 'domain', 'forged.test')", [b.ws]),
      actor,
    ).then(
      () => null,
      codeOf,
    );
    expect(forged).toBe("42501");

    const unset = await withAppRole(pool, async (c) => (await c.query("select id from capture_exclusions")).rows, actor);
    expect(unset).toEqual([]);
  });

  it("CAP-11 an invalid kind fails and the value is normalized", async () => {
    const a = await newWorkspace();
    const actor = { kind: "person" as const, id: a.user };

    const bad = await withWorkspace(
      pool,
      a.ws,
      (c) => c.query("insert into capture_exclusions (workspace_id, kind, value) values ($1, 'topic', 'x')", [a.ws]),
      actor,
    ).then(
      () => null,
      codeOf,
    );
    expect(bad).toBe("23514");

    const store = pgExclusionStore(pool, removers);
    const rule = await store.addExclusion(a.ws, a.user, { kind: "domain", value: "  Example.COM  " });
    expect(rule.kind).toBe("domain");
    expect(rule.value).toBe("example.com");
    const rows = (await pool.query("select kind, value from capture_exclusions where workspace_id = $1", [a.ws])).rows;
    expect(rows).toEqual([{ kind: "domain", value: "example.com" }]);

    expect((await store.listExclusions(a.ws)).map((r) => r.id)).toEqual([rule.id]);
    expect(await store.removeExclusion(a.ws, a.user, rule.id)).toBe(true);
    expect(await store.removeExclusion(a.ws, a.user, rule.id)).toBe(false);
  });

  // a released mail item and, if given, a field value quoting it under `store` ("uuid" = the item id, "source" = its source id)
  const mail = async (ws: string, sender: string, name: string, store: "uuid" | "source" | null) => {
    const sourceId = `acct@x.test:${name}`;
    const id = String(
      (
        await pool.query(
          `insert into capture_items (workspace_id, source_id, sender, subject, status, kind, released_at)
           values ($1, $2, $3, 'Hello', 'released', 'business', now()) returning id`,
          [ws, sourceId, sender],
        )
      ).rows[0].id,
    );
    if (store !== null) {
      await pool.query(
        `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
         values ($1, 'contacts', $2, 'email', $3, 'message', $4, $5, 'test-model', 'extract-contact', 0.9)`,
        [ws, randomUUID(), `value-${name}`, store === "uuid" ? id : sourceId, `quote ${name}`],
      );
    }
    return id;
  };
  const quotes = async (ws: string) =>
    Object.fromEntries(
      (await pool.query("select value, quote from field_values where workspace_id = $1 order by value", [ws])).rows.map((r) => [
        r.value,
        r.quote === null ? null : "kept",
      ]),
    );
  const ruleCount = async (ws: string) =>
    Number((await pool.query("select count(*)::int as n from capture_exclusions where workspace_id = $1", [ws])).rows[0].n);

  it("CAP-74 address and domain rules remove only the matching quotes", async () => {
    const a = await newWorkspace();
    const store = pgExclusionStore(pool, removers);
    await mail(a.ws, "Ann <ann@big.test>", "ann", "uuid");
    await mail(a.ws, "bob@sub.big.test", "bob", "source");
    await mail(a.ws, "cy@other.test", "cy", "source");
    await mail(a.ws, "dee@big.test", "dee", null);
    const all = { "value-ann": "kept", "value-bob": "kept", "value-cy": "kept" };
    const values = async () =>
      (await pool.query("select value from field_values where workspace_id = $1 order by value", [a.ws])).rows.map((r) => r.value);
    expect(await quotes(a.ws)).toEqual(all);

    await store.addExclusion(a.ws, a.user, { kind: "address", value: "Ann@Big.test" });
    expect(await quotes(a.ws)).toEqual({ ...all, "value-ann": null });

    await store.addExclusion(a.ws, a.user, { kind: "domain", value: "big.test" });
    expect(await quotes(a.ws)).toEqual({ ...all, "value-ann": null, "value-bob": null });

    const afterDomain = await quotes(a.ws);
    await store.addExclusion(a.ws, a.user, { kind: "label", value: "news" });
    expect(await quotes(a.ws)).toEqual(afterDomain);

    await store.addExclusion(a.ws, a.user, { kind: "address", value: "dee@big.test" });
    expect(await ruleCount(a.ws)).toBe(4);
    expect(await quotes(a.ws)).toEqual(afterDomain);

    const made = await withWorkspace(pool, a.ws, (c) => createSession(c, { userId: a.user, workspaceId: a.ws }, sessionConfig));
    const app = createApp({ dbReady: async () => true, workspaces: { pool, session: sessionConfig } });
    const res = await app.request("/capture/exclusions", {
      method: "POST",
      headers: { cookie: made.cookie.split(";")[0] ?? "", "content-type": "application/json" },
      body: JSON.stringify({ kind: "address", value: "cy@other.test" }),
    });
    expect(res.status).toBe(201);
    expect(await quotes(a.ws)).toEqual({ "value-ann": null, "value-bob": null, "value-cy": null });
    expect(await values()).toEqual(["value-ann", "value-bob", "value-cy"]);
  });

  it("CAP-75 a function owner without bypassrls makes the purge and the exclusion fail", async () => {
    for (const fn of ["evidence_remove_quotes", "decisions_remove_proposal_quotes"]) {
      const a = await newWorkspace();
      const item = await mail(a.ws, "ann@x.test", "m1", "uuid");
      await pool.query(
        `insert into proposals (workspace_id, action_class, summary, source_type, source_id, evidence_quote)
         values ($1, 'internal_write', 'Update the contact', 'message', $2, 'proposal quote')`,
        [a.ws, item],
      );
      const role = `nobypass_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
      const c = await pool.connect();
      try {
        await c.query("begin");
        await c.query(`create role ${role} nologin nosuperuser nobypassrls`);
        await c.query(
          `do $$ declare f regprocedure; begin
             for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                       where n.nspname = 'public' and p.proname = '${fn}' loop
               execute format('alter function %s owner to ${role}', f);
             end loop;
           end $$`,
        );
        const owners = await c.query("select pg_get_userbyid(proowner) as o from pg_proc where proname = $1", [fn]);
        expect(owners.rows.map((r) => r.o)).toEqual([role]);

        const code = await pgExclusionStore(insideTransaction(c), removers)
          .addExclusion(a.ws, a.user, { kind: "address", value: "ann@x.test" })
          .then(() => null, codeOf);
        expect(code, fn).toBe("42501");

        const q = (sql: string) => c.query(sql, [a.ws]).then((r) => r.rows);
        expect(await q("select quote from field_values where workspace_id = $1")).toEqual([{ quote: "quote m1" }]);
        expect(await q("select status, evidence_quote from proposals where workspace_id = $1")).toEqual([
          { status: "pending", evidence_quote: "proposal quote" },
        ]);
        expect(await q("select id from capture_items where workspace_id = $1")).toHaveLength(1);
        expect(await q("select id from capture_exclusions where workspace_id = $1")).toHaveLength(0);
      } finally {
        await c.query("rollback").catch(() => undefined);
        c.release();
      }
    }
  });

  const payloadProposal = (ws: string, sourceId: string, quote: string, key: string) =>
    pool.query(
      `insert into proposals (workspace_id, action_class, payload, summary, source_type, source_id, evidence_quote, dedupe_key)
       values ($1, 'internal_write', $2::jsonb, 'Update the contact', 'message', $3, 'evidence text', $4)`,
      [ws, JSON.stringify({ kind: "memory.facts", facts: [{ predicate: "job title", object: "Buyer", quote }] }), sourceId, key],
    );
  const payloadRow = async (ws: string, key: string) =>
    (await pool.query("select status, reject_reason, payload, payload::text as text from proposals where workspace_id = $1 and dedupe_key = $2", [ws, key]))
      .rows[0];

  it("CAP-82 purge and exclusion scrub the matching payloads", async () => {
    const a = await newWorkspace();
    const store = pgExclusionStore(pool, payloadRemovers);
    const ann = await mail(a.ws, "Ann <ann@big.test>", "ann", null);
    await mail(a.ws, "b@x.test", "b", null);
    await payloadProposal(a.ws, ann, "quote from ann", "from-ann");
    await payloadProposal(a.ws, "acct@x.test:b", "quote from b", "from-b");

    await store.addExclusion(a.ws, a.user, { kind: "address", value: "Ann@Big.test" });

    const scrubbed = await payloadRow(a.ws, "from-ann");
    expect(scrubbed.payload).toEqual({ kind: "memory.facts", sourceRemoved: true });
    expect(scrubbed).toMatchObject({ status: "rejected", reject_reason: "source-removed" });
    expect(scrubbed.text).not.toContain("quote from ann");
    const kept = await payloadRow(a.ws, "from-b");
    expect(kept).toMatchObject({ status: "pending", reject_reason: null });
    expect(kept.text).toContain("quote from b");
  });

  it("CAP-83 a function owner without bypassrls fails the purge and the exclusion", async () => {
    const a = await newWorkspace();
    const item = await mail(a.ws, "ann@x.test", "m1", null);
    const quote = `payload secret ${randomUUID()}`;
    await payloadProposal(a.ws, item, quote, "secret");
    const fn = "decisions_remove_proposal_payloads";
    const role = `nobypass_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query(`create role ${role} nologin nosuperuser nobypassrls`);
      await c.query(
        `do $$ declare f regprocedure; begin
           for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                     where n.nspname = 'public' and p.proname = '${fn}' loop
             execute format('alter function %s owner to ${role}', f);
           end loop;
         end $$`,
      );
      const owners = await c.query("select pg_get_userbyid(proowner) as o from pg_proc where proname = $1", [fn]);
      expect(owners.rows.map((r) => r.o)).toEqual([role]);

      const code = await pgExclusionStore(insideTransaction(c), payloadRemovers)
        .addExclusion(a.ws, a.user, { kind: "address", value: "ann@x.test" })
        .then(() => null, codeOf);
      expect(code).toBe("42501");

      const q = (sql: string) => c.query(sql, [a.ws]).then((r) => r.rows);
      const rows = await q("select status, payload::text as text from proposals where workspace_id = $1");
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: "pending" });
      expect(rows[0].text).toContain(quote);
      expect(await q("select id from capture_items where workspace_id = $1")).toHaveLength(1);
      expect(await q("select id from capture_exclusions where workspace_id = $1")).toHaveLength(0);
      const logged = spies.flatMap((s) => s.mock.calls.flat()).map(String).join("\n");
      expect(logged).not.toContain(quote);
    } finally {
      for (const s of spies) s.mockRestore();
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  });

  it("CAP-12 two concurrent adds of the same rule keep one row", async () => {
    const a = await newWorkspace();
    const store = pgExclusionStore(pool, removers);
    const results = await Promise.allSettled([
      store.addExclusion(a.ws, a.user, { kind: "domain", value: "example.com" }),
      store.addExclusion(a.ws, a.user, { kind: "domain", value: "example.com" }),
    ]);
    const failed = results.filter((r) => r.status === "rejected");
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(codeOf((failed[0] as PromiseRejectedResult).reason)).toBe("23505");
    const n = (await pool.query("select count(*)::int as n from capture_exclusions where workspace_id = $1", [a.ws])).rows[0].n;
    expect(n).toBe(1);
  });
});
