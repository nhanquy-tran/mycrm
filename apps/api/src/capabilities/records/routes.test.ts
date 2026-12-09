import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

type Json = Record<string, unknown>;

describe.skipIf(!enabled)("records routes (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const appOn = (p: pg.Pool = pool) => createApp({ dbReady: async () => true, workspaces: { pool: p, session } });

  const addUser = async (ws: string, role: "member" | "viewer") => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, user, role]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return { user, cookie: made.cookie.split(";")[0] ?? "" };
  };

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Records routes')", [ws]);
    return { ws, member: await addUser(ws, "member"), viewer: await addUser(ws, "viewer") };
  };

  const call = (cookie: string, method: string, path: string, body?: unknown, app = appOn()) =>
    app.request(path, {
      method,
      headers: { cookie, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  const count = async (table: "contacts" | "companies", ws: string) =>
    Number((await pool.query(`select count(*)::int as n from ${table} where workspace_id = $1`, [ws])).rows[0].n);
  const auditOf = async (ws: string, table: string, rowId?: string) =>
    (
      await pool.query(
        "select operation, actor_kind, actor_id from audit_events where workspace_id = $1 and table_name = $2 and ($3::text is null or row_id = $3) order by id",
        [ws, table, rowId ?? null],
      )
    ).rows as { operation: string; actor_kind: string; actor_id: string | null }[];
  const seedCompany = async (ws: string, name: string) =>
    String((await pool.query("insert into companies (workspace_id, name) values ($1, $2) returning id", [ws, name])).rows[0].id);
  const seedContact = async (ws: string, firstName: string, companyId: string | null = null) =>
    String(
      (
        await pool.query("insert into contacts (workspace_id, first_name, company_id) values ($1, $2, $3) returning id", [
          ws,
          firstName,
          companyId,
        ])
      ).rows[0].id,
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

  it("REC-03 a member creates, reads, updates and deletes a contact", async () => {
    const { ws, member } = await newWorkspace();
    const company = await seedCompany(ws, "Acme");

    const created = await call(member.cookie, "POST", "/records/contacts", { first_name: "Ada", companyId: company });
    expect(created.status).toBe(201);
    const contact = (await created.json()) as Json;
    const id = String(contact.id);
    expect(contact).toMatchObject({ firstName: "Ada", companyId: company });
    expect(JSON.stringify(contact)).not.toContain("workspace");

    const got = await call(member.cookie, "GET", `/records/contacts/${id}`);
    expect(got.status).toBe(200);
    expect(await got.json()).toMatchObject({ id, firstName: "Ada" });

    const patched = await call(member.cookie, "PATCH", `/records/contacts/${id}`, { last_name: "Lovelace" });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({ id, firstName: "Ada", lastName: "Lovelace", companyId: company });

    const deleted = await call(member.cookie, "DELETE", `/records/contacts/${id}`);
    expect(deleted.status).toBe(204);
    expect((await call(member.cookie, "GET", `/records/contacts/${id}`)).status).toBe(404);

    const events = await auditOf(ws, "contacts", id);
    expect(events.map((e) => e.operation)).toEqual(["insert", "update", "delete"]);
    for (const e of events) expect(e).toMatchObject({ actor_kind: "person", actor_id: member.user });
  });

  it("REC-03 get, update and delete of a missing contact answer 404", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const bContact = await seedContact(b.ws, "Bob");
    const missing = randomUUID();

    const answers = [
      await call(a.member.cookie, "GET", `/records/contacts/${missing}`),
      await call(a.member.cookie, "PATCH", `/records/contacts/${missing}`, { first_name: "X" }),
      await call(a.member.cookie, "DELETE", `/records/contacts/${missing}`),
      await call(a.member.cookie, "GET", "/records/contacts/nope"),
      await call(a.member.cookie, "PATCH", "/records/contacts/nope", { first_name: "X" }),
      await call(a.member.cookie, "DELETE", `/records/contacts/${bContact}`),
    ];
    expect(answers.map((r) => r.status)).toEqual([404, 404, 404, 404, 404, 404]);

    const still = await pool.query("select first_name from contacts where id = $1", [bContact]);
    expect(still.rows).toEqual([{ first_name: "Bob" }]);
  });

  it("REC-03 a contact linked to another workspace's company answers 400", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const aCompany = await seedCompany(a.ws, "A Co");
    const bCompany = await seedCompany(b.ws, "B Co");
    const contact = await seedContact(a.ws, "Ann", aCompany);
    const eventsBefore = (await auditOf(a.ws, "contacts")).length;

    const post = await call(a.member.cookie, "POST", "/records/contacts", { first_name: "Eve", companyId: bCompany });
    expect(post.status).toBe(400);
    expect(await post.json()).toEqual({ error: "company_not_found" });
    const patch = await call(a.member.cookie, "PATCH", `/records/contacts/${contact}`, { companyId: bCompany });
    expect(patch.status).toBe(400);
    expect(await patch.json()).toEqual({ error: "company_not_found" });

    expect(await count("contacts", a.ws)).toBe(1);
    const kept = await pool.query("select company_id from contacts where id = $1", [contact]);
    expect(kept.rows[0].company_id).toBe(aCompany);
    expect((await auditOf(a.ws, "contacts")).length).toBe(eventsBefore);
  });

  it("REC-04 a member creates, reads, updates and deletes a company", async () => {
    const { ws, member } = await newWorkspace();

    const created = await call(member.cookie, "POST", "/records/companies", { name: "Acme" });
    expect(created.status).toBe(201);
    const acme = (await created.json()) as Json;
    const id = String(acme.id);
    expect(acme).toMatchObject({ name: "Acme" });

    const got = await call(member.cookie, "GET", `/records/companies/${id}`);
    expect(got.status).toBe(200);
    expect(await got.json()).toMatchObject({ id, name: "Acme" });

    const patched = await call(member.cookie, "PATCH", `/records/companies/${id}`, { domain: "acme.test" });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({ id, name: "Acme", domain: "acme.test" });

    const duplicate = await call(member.cookie, "POST", "/records/companies", { name: "acme" });
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toEqual({ error: "conflict" });
    expect(await count("companies", ws)).toBe(1);

    const beta = (await (await call(member.cookie, "POST", "/records/companies", { name: "Beta" })).json()) as Json;
    const rename = await call(member.cookie, "PATCH", `/records/companies/${String(beta.id)}`, { name: "ACME" });
    expect(rename.status).toBe(409);
    const betaRow = await pool.query("select name from companies where id = $1", [beta.id]);
    expect(betaRow.rows[0].name).toBe("Beta");

    const deleted = await call(member.cookie, "DELETE", `/records/companies/${id}`);
    expect(deleted.status).toBe(204);
    expect(await count("companies", ws)).toBe(1);
  });

  it("REC-07 a viewer can list but cannot write", async () => {
    const { ws, member, viewer } = await newWorkspace();

    expect((await call(viewer.cookie, "GET", "/records/contacts")).status).toBe(200);
    const denied = await call(viewer.cookie, "POST", "/records/contacts", { first_name: "Vic" });
    expect(denied.status).toBe(403);
    expect(await count("contacts", ws)).toBe(0);

    const ok = await call(member.cookie, "POST", "/records/contacts", { first_name: "Mia" });
    expect(ok.status).toBe(201);
    expect(await count("contacts", ws)).toBe(1);
  });

  it("REC-08 bad input and a store failure answer 400 and 503", async () => {
    const { ws, member } = await newWorkspace();
    const queries: string[] = [];
    const mode = { fail: false };
    const track = (client: pg.PoolClient): pg.PoolClient =>
      new Proxy(client, {
        get(target, prop) {
          if (prop === "query") {
            return (...args: unknown[]) => {
              const sql = typeof args[0] === "string" ? args[0] : "";
              if (/\bcontacts\b/.test(sql)) {
                queries.push(sql);
                if (mode.fail) throw Object.assign(new Error("store down"), { code: "08006" });
              }
              return (target.query as (...a: unknown[]) => unknown)(...args);
            };
          }
          const value: unknown = Reflect.get(target, prop);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    const failing = new Proxy(pool, {
      get(target, prop) {
        if (prop === "connect") return async () => track(await target.connect());
        const value: unknown = Reflect.get(target, prop);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const app = appOn(failing);
    const eventsBefore = (await auditOf(ws, "contacts")).length;

    const bad = await call(member.cookie, "POST", "/records/contacts", { first_name: 42 }, app);
    expect(bad.status).toBe(400);
    expect(queries).toEqual([]);
    expect(await count("contacts", ws)).toBe(0);

    mode.fail = true;
    const down = await call(member.cookie, "POST", "/records/contacts", { first_name: "Ada" }, app);
    expect(down.status).toBe(503);
    expect(await down.json()).toEqual({ error: "unavailable" });
    expect(queries.length).toBeGreaterThan(0);
    expect(await count("contacts", ws)).toBe(0);
    expect((await auditOf(ws, "contacts")).length).toBe(eventsBefore);
  });

  it("REC-09 lists page at the limit without repeats", async () => {
    const { ws, member } = await newWorkspace();
    const company = await seedCompany(ws, "Acme");
    // C1 is the newest (1 second old), C120 the oldest
    await pool.query(
      `insert into contacts (workspace_id, first_name, created_at)
       select $1, 'C' || i, now() - (i || ' seconds')::interval from generate_series(1, 120) i`,
      [ws],
    );
    await pool.query("update contacts set company_id = $2 where workspace_id = $1 and first_name in ('C5', 'C60', 'C110')", [ws, company]);

    const first = (await (await call(member.cookie, "GET", "/records/contacts?limit=100")).json()) as { contacts: Json[]; next: string | null };
    expect(first.contacts).toHaveLength(100);
    expect(first.contacts.map((c) => c.firstName)).toEqual(Array.from({ length: 100 }, (_, i) => `C${i + 1}`));
    expect(first.next).toEqual(expect.any(String));

    const second = (await (
      await call(member.cookie, "GET", `/records/contacts?limit=100&cursor=${encodeURIComponent(String(first.next))}`)
    ).json()) as { contacts: Json[]; next: string | null };
    expect(second.contacts.map((c) => c.firstName)).toEqual(Array.from({ length: 20 }, (_, i) => `C${i + 101}`));
    expect(second.next).toBeNull();
    const ids = [...first.contacts, ...second.contacts].map((c) => c.id);
    expect(new Set(ids).size).toBe(120);

    const filtered = (await (await call(member.cookie, "GET", `/records/contacts?companyId=${company}`)).json()) as { contacts: Json[] };
    expect(filtered.contacts.map((c) => c.firstName)).toEqual(["C5", "C60", "C110"]);

    expect((await call(member.cookie, "GET", "/records/contacts?companyId=nope")).status).toBe(400);
    expect((await call(member.cookie, "GET", "/records/contacts?limit=101")).status).toBe(400);
    expect((await call(member.cookie, "GET", "/records/contacts?limit=0")).status).toBe(400);

    const companies = (await (await call(member.cookie, "GET", "/records/companies")).json()) as { companies: Json[]; next: string | null };
    expect(companies.companies).toHaveLength(1);
    expect(companies.next).toBeNull();
  });

  it("REC-09 a deleted cursor row does not end the list and a bad cursor answers 400", async () => {
    const { ws, member } = await newWorkspace();
    await pool.query(
      `insert into contacts (workspace_id, first_name, created_at)
       select $1, 'C' || i, now() - (i || ' seconds')::interval from generate_series(1, 120) i`,
      [ws],
    );
    const first = (await (await call(member.cookie, "GET", "/records/contacts?limit=100")).json()) as { contacts: Json[]; next: string };
    const last = first.contacts[99];
    expect(last?.firstName).toBe("C100");

    await pool.query("delete from contacts where id = $1", [last?.id]);
    const next = await call(member.cookie, "GET", `/records/contacts?limit=100&cursor=${encodeURIComponent(first.next)}`);
    expect(next.status).toBe(200);
    const page = (await next.json()) as { contacts: Json[]; next: string | null };
    expect(page.contacts.map((c) => c.firstName)).toEqual(Array.from({ length: 20 }, (_, i) => `C${i + 101}`));

    const bad = await call(member.cookie, "GET", "/records/contacts?cursor=not-a-cursor");
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "invalid_cursor" });
  });

  const seedStage = async (ws: string, name: string) =>
    String((await pool.query("insert into pipeline_stages (workspace_id, name) values ($1, $2) returning id", [ws, name])).rows[0].id);
  const seedDeal = async (ws: string, name: string, stage: string | null = null) =>
    String((await pool.query("insert into deals (workspace_id, name, stage_id) values ($1, $2, $3) returning id", [ws, name, stage])).rows[0].id);
  const countOf = async (table: string, ws: string) =>
    Number((await pool.query(`select count(*)::int as n from ${table} where workspace_id = $1`, [ws])).rows[0].n);

  it("REC-21 a member creates, renames and deletes a stage, and the duplicate answers 409", async () => {
    const { ws, member } = await newWorkspace();
    const stage = await seedStage(ws, "New");
    const deal = await seedDeal(ws, "Deal", stage);

    const created = await call(member.cookie, "POST", "/records/pipeline-stages", { name: "Qualified" });
    expect(created.status).toBe(201);
    const qualified = String(((await created.json()) as Json).id);

    const rename = await call(member.cookie, "PATCH", `/records/pipeline-stages/${qualified}`, { name: "NEW" });
    expect(rename.status).toBe(409);
    expect((await pool.query("select name from pipeline_stages where id = $1", [qualified])).rows[0].name).toBe("Qualified");

    const deleted = await call(member.cookie, "DELETE", `/records/pipeline-stages/${stage}`);
    expect(deleted.status).toBe(204);
    const kept = await pool.query("select stage_id from deals where id = $1", [deal]);
    expect(kept.rows).toEqual([{ stage_id: null }]);

    const dup = await call(member.cookie, "POST", "/records/pipeline-stages", { name: "qualified" });
    expect(dup.status).toBe(409);
    expect(await countOf("pipeline_stages", ws)).toBe(1);
  });

  it("REC-22 a member creates, reads, updates and deletes a deal, and a foreign link answers 400", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const stage = await seedStage(a.ws, "New");
    const company = await seedCompany(a.ws, "Acme");
    const bContact = await seedContact(b.ws, "Bob");

    const created = await call(a.member.cookie, "POST", "/records/deals", { name: "Expansion", stageId: stage, companyId: company });
    expect(created.status).toBe(201);
    const deal = (await created.json()) as Json;
    const id = String(deal.id);
    expect(deal).toMatchObject({ name: "Expansion", stageId: stage, companyId: company });
    expect(JSON.stringify(deal)).not.toContain("workspace");

    expect((await call(a.member.cookie, "GET", `/records/deals/${id}`)).status).toBe(200);
    const patched = await call(a.member.cookie, "PATCH", `/records/deals/${id}`, { amount: "1500.50" });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({ id, amount: "1500.50", name: "Expansion" });

    const foreign = await call(a.member.cookie, "POST", "/records/deals", { name: "Sneaky", contactId: bContact });
    expect(foreign.status).toBe(400);
    expect(await foreign.json()).toEqual({ error: "link_not_found" });
    expect(await countOf("deals", a.ws)).toBe(1);

    expect((await call(a.member.cookie, "DELETE", `/records/deals/${id}`)).status).toBe(204);
    const events = await auditOf(a.ws, "deals", id);
    expect(events.map((e) => e.operation)).toEqual(["insert", "update", "delete"]);
    for (const e of events) expect(e).toMatchObject({ actor_kind: "person", actor_id: a.member.user });
  });

  it("REC-23 a member creates and completes a task, and bad links answer 400", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const deal = await seedDeal(a.ws, "D");
    const contact = await seedContact(a.ws, "Ann");
    const bContact = await seedContact(b.ws, "Bob");
    const m = a.member.cookie;

    const created = await call(m, "POST", "/records/tasks", { title: "Call back", dealId: deal });
    expect(created.status).toBe(201);
    const id = String(((await created.json()) as Json).id);

    expect((await call(m, "POST", "/records/tasks", { title: "Nolink" })).status).toBe(400);
    expect((await call(m, "POST", "/records/tasks", { title: "Both", dealId: deal, contactId: contact })).status).toBe(400);
    expect(await countOf("tasks", a.ws)).toBe(1);

    const done = await call(m, "PATCH", `/records/tasks/${id}`, { completedAt: "2026-01-02T10:00:00Z" });
    expect(done.status).toBe(200);
    const doneBody = (await done.json()) as Json;
    expect(doneBody.completedAt).toEqual(expect.any(String));
    expect(doneBody.dealId).toBe(deal);

    const moved = await call(m, "PATCH", `/records/tasks/${id}`, { contactId: contact });
    expect(moved.status).toBe(200);
    expect(await moved.json()).toMatchObject({ contactId: contact, dealId: null });

    const two = await call(m, "PATCH", `/records/tasks/${id}`, { dealId: deal, contactId: contact });
    expect(two.status).toBe(400);
    const row = await pool.query("select deal_id, contact_id from tasks where id = $1", [id]);
    expect(row.rows).toEqual([{ deal_id: null, contact_id: contact }]);

    const foreign = await call(m, "POST", "/records/tasks", { title: "X", contactId: bContact });
    expect(foreign.status).toBe(400);
    expect(await foreign.json()).toEqual({ error: "link_not_found" });
    expect(await countOf("tasks", a.ws)).toBe(1);

    const events = await auditOf(a.ws, "tasks", id);
    expect(events.map((e) => e.operation)).toEqual(["insert", "update", "update"]);
    for (const e of events) expect(e).toMatchObject({ actor_kind: "person", actor_id: a.member.user });
  });

  it("REC-24 a member writes a note on a company and edits it", async () => {
    const { ws, member } = await newWorkspace();
    const company = await seedCompany(ws, "Acme");
    const contact = await seedContact(ws, "Ann");
    const m = member.cookie;

    const created = await call(m, "POST", "/records/notes", { body: "Met the founder", companyId: company });
    expect(created.status).toBe(201);
    const note = (await created.json()) as Json;
    const id = String(note.id);
    expect(note).toMatchObject({ body: "Met the founder", companyId: company });

    expect((await call(m, "GET", `/records/notes/${id}`)).status).toBe(200);
    const edited = await call(m, "PATCH", `/records/notes/${id}`, { body: "Met the founder twice" });
    expect(edited.status).toBe(200);
    expect(await edited.json()).toMatchObject({ body: "Met the founder twice", companyId: company });

    const moved = await call(m, "PATCH", `/records/notes/${id}`, { contactId: contact });
    expect(moved.status).toBe(200);
    expect(await moved.json()).toMatchObject({ contactId: contact, companyId: null });

    expect((await call(m, "DELETE", `/records/notes/${id}`)).status).toBe(204);
    const events = await auditOf(ws, "notes", id);
    expect(events.map((e) => e.operation)).toEqual(["insert", "update", "update", "delete"]);
    for (const e of events) expect(e).toMatchObject({ actor_kind: "person", actor_id: member.user });
  });

  it("REC-27 a viewer can list but cannot write", async () => {
    const { ws, member, viewer } = await newWorkspace();

    expect((await call(viewer.cookie, "GET", "/records/deals")).status).toBe(200);
    expect((await call(viewer.cookie, "POST", "/records/deals", { name: "Nope" })).status).toBe(403);
    expect(await countOf("deals", ws)).toBe(0);

    expect((await call(member.cookie, "POST", "/records/deals", { name: "Yes" })).status).toBe(201);
    expect(await countOf("deals", ws)).toBe(1);
  });

  it("REC-28 bad input and a store failure answer 400 and 503", async () => {
    const { ws, member } = await newWorkspace();
    const queries: string[] = [];
    const mode = { fail: false };
    const track = (client: pg.PoolClient): pg.PoolClient =>
      new Proxy(client, {
        get(target, prop) {
          if (prop === "query") {
            return (...args: unknown[]) => {
              const sql = typeof args[0] === "string" ? args[0] : "";
              if (/\bdeals\b/.test(sql)) {
                queries.push(sql);
                if (mode.fail) throw Object.assign(new Error("store down"), { code: "08006" });
              }
              return (target.query as (...a: unknown[]) => unknown)(...args);
            };
          }
          const value: unknown = Reflect.get(target, prop);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    const failing = new Proxy(pool, {
      get(target, prop) {
        if (prop === "connect") return async () => track(await target.connect());
        const value: unknown = Reflect.get(target, prop);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const app = appOn(failing);
    const eventsBefore = (await auditOf(ws, "deals")).length;

    const bad = await call(member.cookie, "POST", "/records/deals", { name: 42 }, app);
    expect(bad.status).toBe(400);
    expect(queries).toEqual([]);
    expect(await countOf("deals", ws)).toBe(0);

    mode.fail = true;
    const down = await call(member.cookie, "POST", "/records/deals", { name: "Ok" }, app);
    expect(down.status).toBe(503);
    expect(await down.json()).toEqual({ error: "unavailable" });
    expect(queries.length).toBeGreaterThan(0);
    expect(await countOf("deals", ws)).toBe(0);
    expect((await auditOf(ws, "deals")).length).toBe(eventsBefore);
  });

  it("REC-28 a null stage position answers 400 without a query", async () => {
    const { ws, member } = await newWorkspace();
    const stage = await seedStage(ws, "New");

    const bad = await call(member.cookie, "PATCH", `/records/pipeline-stages/${stage}`, { position: null });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "invalid_request" });
    const created = await call(member.cookie, "POST", "/records/pipeline-stages", { name: "Won", position: null });
    expect(created.status).toBe(400);
    expect(await countOf("pipeline_stages", ws)).toBe(1);
  });

  it("REC-29 a deal list pages at the limit without repeats", async () => {
    const { ws, member } = await newWorkspace();
    // D1 is the newest (1 second old), D120 the oldest
    await pool.query(
      `insert into deals (workspace_id, name, created_at)
       select $1, 'D' || i, now() - (i || ' seconds')::interval from generate_series(1, 120) i`,
      [ws],
    );

    const first = (await (await call(member.cookie, "GET", "/records/deals?limit=100")).json()) as { deals: Json[]; next: string | null };
    expect(first.deals.map((d) => d.name)).toEqual(Array.from({ length: 100 }, (_, i) => `D${i + 1}`));
    expect(first.next).toEqual(expect.any(String));

    const second = (await (
      await call(member.cookie, "GET", `/records/deals?limit=100&cursor=${encodeURIComponent(String(first.next))}`)
    ).json()) as { deals: Json[]; next: string | null };
    expect(second.deals.map((d) => d.name)).toEqual(Array.from({ length: 20 }, (_, i) => `D${i + 101}`));
    expect(second.next).toBeNull();
    expect(new Set([...first.deals, ...second.deals].map((d) => d.id)).size).toBe(120);

    const bad = await call(member.cookie, "GET", "/records/deals?cursor=not-a-cursor");
    expect(bad.status).toBe(400);
    expect((await call(member.cookie, "GET", "/records/deals?limit=101")).status).toBe(400);
  });
});
