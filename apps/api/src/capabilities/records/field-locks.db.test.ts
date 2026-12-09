import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { pgEvidenceStore } from "../evidence";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";
import { applyAiValue } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });
const system = { kind: "system", id: null } as const;
const admitted = { admitted: true } as const;

type Query = (sql: unknown, ...rest: unknown[]) => Promise<unknown>;

// a pool whose clients reject any query whose text matches `fail`
const failingPool = (pool: pg.Pool, fail: RegExp): pg.Pool => {
  const wrapped = {
    query: pool.query.bind(pool),
    connect: async () => {
      const client = await pool.connect();
      return new Proxy(client, {
        get(target, prop) {
          if (prop === "query") {
            return (sql: unknown, ...rest: unknown[]) =>
              typeof sql === "string" && fail.test(sql)
                ? Promise.reject(new Error("forced failure"))
                : (target.query.bind(target) as Query)(sql, ...rest);
          }
          const v: unknown = Reflect.get(target, prop);
          return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
        },
      });
    },
  };
  return wrapped as unknown as pg.Pool;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!enabled)("field locks (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const addUser = async (ws: string, role: "member" | "viewer") => {
    const id = randomUUID();
    users.push(id);
    await pool.query("insert into users (id, email) values ($1, $2)", [id, `${id}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, id, role]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: id, workspaceId: ws }, session));
    return { id, cookie: made.cookie.split(";")[0] ?? "" };
  };
  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Field locks')", [ws]);
    return { ws, member: await addUser(ws, "member"), viewer: await addUser(ws, "viewer") };
  };
  const seed = async (sql: string, params: unknown[]) => String(((await pool.query(sql, params)).rows[0] as { id: string }).id);
  const seedContact = (ws: string, firstName = "Ada", title: string | null = null) =>
    seed("insert into contacts (workspace_id, first_name, title) values ($1, $2, $3) returning id", [ws, firstName, title]);
  const seedCompany = (ws: string) => seed("insert into companies (workspace_id, name) values ($1, 'Acme') returning id", [ws]);
  const seedDeal = (ws: string) => seed("insert into deals (workspace_id, name) values ($1, 'Big deal') returning id", [ws]);

  const ai = (recordTable: string, recordId: string, field: string, value: string | null, extra: Record<string, unknown> = {}) => ({
    recordTable,
    recordId,
    field,
    value,
    sourceType: "message",
    sourceId: "m-1",
    quote: "a quote",
    model: "test-model",
    task: "extract",
    confidence: 0.8,
    ...extra,
  });

  const send = (app: ReturnType<typeof createApp>, cookie: string, method: string, path: string, body: unknown) =>
    app.request(path, { method, headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });

  const edits = async (recordId: string) =>
    (
      await pool.query("select field, value, edited_by from person_edits where record_id = $1 order by field", [recordId])
    ).rows as { field: string; value: string | null; edited_by: string }[];
  const evidence = async (recordId: string, field?: string) =>
    (
      await pool.query("select value, created_at from field_values where record_id = $1 and ($2::text is null or field = $2) order by created_at", [
        recordId,
        field ?? null,
      ])
    ).rows as { value: string | null; created_at: Date }[];
  const column = async (table: string, id: string, col: string) =>
    ((await pool.query(`select ${col} as v from ${table} where id = $1`, [id])).rows[0] as { v: string | null } | undefined)?.v;
  const count = async (sql: string, params: unknown[]) => Number(((await pool.query(sql, params)).rows[0] as { n: string }).n);
  const auditCount = (ws: string) => count("select count(*) as n from audit_events where workspace_id = $1", [ws]);

  const makeApp = (p: pg.Pool = pool) => createApp({ dbReady: async () => true, workspaces: { pool: p, session } });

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

  it("EVD-72 patching fields records one person edit each", async () => {
    const { ws, member } = await newWorkspace();
    const contact = await seedContact(ws);
    const company = await seedCompany(ws);
    const deal = await seedDeal(ws);
    await pool.query("update contacts set phone = '555' where id = $1", [contact]);
    const app = makeApp();

    expect((await send(app, member.cookie, "PATCH", `/records/contacts/${contact}`, { first_name: " Grace ", phone: null })).status).toBe(200);
    expect((await send(app, member.cookie, "PATCH", `/records/companies/${company}`, { domain: " acme.io " })).status).toBe(200);
    expect((await send(app, member.cookie, "PATCH", `/records/deals/${deal}`, { amount: "12.50" })).status).toBe(200);

    expect(await edits(contact)).toEqual([
      { field: "firstName", value: "Grace", edited_by: member.id },
      { field: "phone", value: null, edited_by: member.id },
    ]);
    expect(await edits(company)).toEqual([{ field: "domain", value: "acme.io", edited_by: member.id }]);
    expect(await edits(deal)).toEqual([{ field: "amount", value: "12.50", edited_by: member.id }]);

    const store = pgEvidenceStore(pool);
    const win = (recordTable: string, recordId: string, field: string) => store.getWinningValue(ws, { recordTable, recordId, field });
    expect(await win("contacts", contact, "firstName")).toMatchObject({ value: "Grace", source: "person" });
    expect(await win("contacts", contact, "phone")).toMatchObject({ value: null, source: "person" });
    expect(await win("companies", company, "domain")).toMatchObject({ value: "acme.io", source: "person" });
    expect(await win("deals", deal, "amount")).toMatchObject({ value: "12.50", source: "person" });
  });

  it("EVD-72 a value typed on create is locked against AI writes", async () => {
    const { ws, member } = await newWorkspace();
    const app = makeApp();
    const res = await send(app, member.cookie, "POST", "/records/contacts", { first_name: "Ada", title: "Founder", phone: null });
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };

    expect((await edits(id)).map((e) => [e.field, e.value, e.edited_by])).toEqual([
      ["firstName", "Ada", member.id],
      ["title", "Founder", member.id],
    ]);

    const title = await applyAiValue(pool, ws, ai("contacts", id, "title", "Boss"), admitted);
    const phone = await applyAiValue(pool, ws, ai("contacts", id, "phone", "555"), admitted);
    expect(title).toEqual({ applied: false, reason: "locked" });
    expect(phone).toEqual({ applied: true });
    expect(await column("contacts", id, "title")).toBe("Founder");
    expect(await column("contacts", id, "phone")).toBe("555");
  });

  it("EVD-73 refused and failed patches leave no edit", async () => {
    const { ws, member, viewer } = await newWorkspace();
    const contact = await seedContact(ws, "Ada");
    const failing = makeApp(failingPool(pool, /insert into person_edits/i));
    const contactsBefore = await count("select count(*) as n from contacts where workspace_id = $1", [ws]);

    const asViewer = await send(failing, viewer.cookie, "PATCH", `/records/contacts/${contact}`, { first_name: "Eve" });
    const missing = await send(failing, member.cookie, "PATCH", `/records/contacts/${randomUUID()}`, { first_name: "Eve" });
    const invalid = await send(failing, member.cookie, "PATCH", `/records/contacts/${contact}`, { first_name: "   " });
    const patchFails = await send(failing, member.cookie, "PATCH", `/records/contacts/${contact}`, { first_name: "Eve" });
    const postFails = await send(failing, member.cookie, "POST", "/records/contacts", { first_name: "Zed" });

    expect([asViewer.status, missing.status, invalid.status, patchFails.status, postFails.status]).toEqual([403, 404, 400, 503, 503]);
    expect(await count("select count(*) as n from person_edits where workspace_id = $1", [ws])).toBe(0);
    expect(await column("contacts", contact, "first_name")).toBe("Ada");
    expect(await count("select count(*) as n from contacts where workspace_id = $1", [ws])).toBe(contactsBefore);
  });

  it("EVD-74 an AI write applies even when an earlier-started transaction writes last", async () => {
    const { ws } = await newWorkspace();
    const contact = await seedContact(ws);
    const results: unknown[] = [];

    await withWorkspace(
      pool,
      ws,
      async (t1) => {
        results.push(await applyAiValue(pool, ws, ai("contacts", contact, "title", "CEO"), admitted));
        results.push(await applyAiValue(pool, ws, ai("contacts", contact, "title", "CTO"), { admitted: true, client: t1 }));
      },
      system,
    );

    expect(results).toEqual([{ applied: true }, { applied: true }]);
    const rows = await evidence(contact, "title");
    expect(rows).toHaveLength(2);
    expect(await column("contacts", contact, "title")).toBe("CTO");
    const cto = rows.find((r) => r.value === "CTO");
    const ceo = rows.find((r) => r.value === "CEO");
    expect((cto?.created_at.getTime() ?? Infinity) < (ceo?.created_at.getTime() ?? 0)).toBe(true);
  });

  it("EVD-74 two AI writes on a caller's client join the caller's transaction", async () => {
    const { ws } = await newWorkspace();
    const contact = await seedContact(ws, "Ada", "Old");
    const results: unknown[] = [];
    let inside: string | null | undefined;
    const sentinel = new Error("roll back");

    await expect(
      withWorkspace(
        pool,
        ws,
        async (client) => {
          results.push(await applyAiValue(pool, ws, ai("contacts", contact, "title", "A"), { admitted: true, client }));
          results.push(await applyAiValue(pool, ws, ai("contacts", contact, "title", "B"), { admitted: true, client }));
          inside = ((await client.query("select title from contacts where id = $1", [contact])).rows[0] as { title: string | null }).title;
          throw sentinel;
        },
        system,
      ),
    ).rejects.toBe(sentinel);

    expect(results).toEqual([{ applied: true }, { applied: true }]);
    expect(inside).toBe("B");
    expect(await evidence(contact)).toHaveLength(0);
    expect(await column("contacts", contact, "title")).toBe("Old");
  });

  it("EVD-75 the AI never overwrites a person's value, including an empty one", async () => {
    const { ws, member } = await newWorkspace();
    const contact = await seedContact(ws);
    await pool.query("update contacts set phone = '555' where id = $1", [contact]);
    const app = makeApp();

    expect(await applyAiValue(pool, ws, ai("contacts", contact, "title", "Cofounder"), admitted)).toEqual({ applied: true });
    expect((await send(app, member.cookie, "PATCH", `/records/contacts/${contact}`, { title: "Owner" })).status).toBe(200);
    expect((await send(app, member.cookie, "PATCH", `/records/contacts/${contact}`, { phone: null })).status).toBe(200);

    const title = await applyAiValue(pool, ws, ai("contacts", contact, "title", "CEO", { confidence: 1 }), admitted);
    const phone = await applyAiValue(pool, ws, ai("contacts", contact, "phone", "999"), admitted);

    expect(title).toEqual({ applied: false, reason: "locked" });
    expect(phone).toEqual({ applied: false, reason: "locked" });
    expect(await evidence(contact, "title")).toHaveLength(2);
    expect(await evidence(contact, "phone")).toHaveLength(1);
    expect(await column("contacts", contact, "title")).toBe("Owner");
    expect(await column("contacts", contact, "phone")).toBeNull();
  });

  it("EVD-76 a person's edit and an AI write racing leave the person's value", async () => {
    const { ws, member } = await newWorkspace();
    const contact = await seedContact(ws, "Ada", "Old");
    const app = makeApp();

    const holder = await pool.connect();
    let released = false;
    try {
      await holder.query("begin");
      await holder.query("select id from contacts where id = $1 for update", [contact]);
      const aiWrite = applyAiValue(pool, ws, ai("contacts", contact, "title", "From AI"), admitted).catch((e: unknown) => e);
      const patch = send(app, member.cookie, "PATCH", `/records/contacts/${contact}`, { title: "From person" });
      await sleep(300);
      await holder.query("commit");
      released = true;
      holder.release();
      const [aiResult, patchResult] = await Promise.all([aiWrite, patch]);
      expect(aiResult).not.toBeInstanceOf(Error);
      expect(aiResult).toMatchObject({ applied: expect.any(Boolean) });
      expect(patchResult.status).toBe(200);
    } finally {
      if (!released) {
        await holder.query("rollback").catch(() => undefined);
        holder.release();
      }
    }

    expect(await column("contacts", contact, "title")).toBe("From person");
  });

  it("EVD-77 an invalid AI value writes nothing", async () => {
    const { ws } = await newWorkspace();
    const contact = await seedContact(ws, "Ada", "Old");
    const deal = await seedDeal(ws);
    const evidenceBefore = await count("select count(*) as n from field_values where workspace_id = $1", [ws]);
    const auditBefore = await auditCount(ws);

    const calls = [
      applyAiValue(pool, ws, ai("contacts", contact, "title", "X"), { admitted: false }),
      applyAiValue(pool, ws, ai("contacts", contact, "first_name", "Grace"), admitted),
      applyAiValue(pool, ws, ai("contacts", contact, "firstName", "  "), admitted),
      applyAiValue(pool, ws, ai("contacts", contact, "companyId", "nope"), admitted),
      applyAiValue(pool, ws, ai("deals", deal, "amount", "abc"), admitted),
      applyAiValue(pool, ws, ai("deals", deal, "amount", "1.234"), admitted),
      applyAiValue(pool, ws, ai("contacts", contact, "title", "X", { quote: "" }), admitted),
    ];
    const settled = await Promise.allSettled(calls);

    expect(settled.map((s) => s.status)).toEqual(Array(7).fill("rejected"));
    expect(await count("select count(*) as n from field_values where workspace_id = $1", [ws])).toBe(evidenceBefore);
    expect(await auditCount(ws)).toBe(auditBefore);
    expect(await column("contacts", contact, "title")).toBe("Old");
    expect(await column("contacts", contact, "first_name")).toBe("Ada");
    expect(await column("contacts", contact, "company_id")).toBeNull();
    expect(await column("deals", deal, "amount")).toBeNull();
  });

  it("EVD-78 a failed winner read writes nothing", async () => {
    const { ws } = await newWorkspace();
    const contact = await seedContact(ws, "Ada", "Old");
    const failing = failingPool(pool, /person_edits/i);

    await expect(applyAiValue(failing, ws, ai("contacts", contact, "title", "New"), admitted)).rejects.toThrow();

    expect(await evidence(contact)).toHaveLength(0);
    expect(await column("contacts", contact, "title")).toBe("Old");
  });

  it("EVD-79 another workspace's record is not found and nothing is written", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const bContact = await seedContact(b.ws, "Bob", "Old");
    const app = makeApp();

    const patch = await send(app, a.member.cookie, "PATCH", `/records/contacts/${bContact}`, { title: "Hacked" });
    await expect(applyAiValue(pool, a.ws, ai("contacts", bContact, "title", "Hacked"), admitted)).rejects.toThrow(/not found/i);

    expect(patch.status).toBe(404);
    expect(await evidence(bContact)).toHaveLength(0);
    expect(await edits(bContact)).toHaveLength(0);
    expect(await column("contacts", bContact, "title")).toBe("Old");
  });
});
