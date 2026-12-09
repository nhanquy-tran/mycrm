import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SavedViewView } from "@mycrm/shared";
import { createApp } from "../../app";
import { checkAuditCoverage } from "../audit";
import { createSession, loadSessionConfig, withAppRole, withWorkspace } from "../workspaces";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

type Json = Record<string, unknown>;
type Table = { rows: { id: string; name?: string }[]; next: string | null };
type Views = { views: SavedViewView[]; next: string | null };

describe.skipIf(!enabled)("table views (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const appOn = () => createApp({ dbReady: async () => true, workspaces: { pool, session } });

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
    await pool.query("insert into workspaces (id, name) values ($1, 'Table views')", [ws]);
    return { ws, member: await addUser(ws, "member"), other: await addUser(ws, "member"), viewer: await addUser(ws, "viewer") };
  };

  const call = (cookie: string, method: string, path: string, body?: unknown) =>
    appOn().request(path, {
      method,
      headers: { cookie, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  const table = async (cookie: string, entity: string, query = ""): Promise<Table> => {
    const res = await call(cookie, "GET", `/records/table/${entity}${query}`);
    expect(res.status, query).toBe(200);
    return (await res.json()) as Table;
  };

  const seedView = async (ws: string, user: string, name: string, entity = "contacts", ageMinutes = 0) =>
    String(
      (
        await pool.query(
          `insert into saved_views (workspace_id, user_id, entity, name, created_at)
           values ($1, $2, $3, $4, now() - make_interval(mins => $5::int)) returning id`,
          [ws, user, entity, name, ageMinutes],
        )
      ).rows[0].id,
    );
  const viewCount = async (ws: string, user: string, name: string, entity = "contacts") =>
    Number(
      (
        await pool.query(
          "select count(*)::int as n from saved_views where workspace_id = $1 and user_id = $2 and entity = $3 and lower(btrim(name)) = lower($4)",
          [ws, user, entity, name],
        )
      ).rows[0].n,
    );
  const auditOf = async (ws: string, rowId: string) =>
    (
      await pool.query(
        "select operation, actor_kind, actor_id from audit_events where workspace_id = $1 and table_name = 'saved_views' and row_id = $2 order by id",
        [ws, rowId],
      )
    ).rows as { operation: string; actor_kind: string; actor_id: string | null }[];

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

  it("REC-50 migration creates saved_views with forced RLS, grants and the audit trigger", async () => {
    const cls = await pool.query("select relrowsecurity, relforcerowsecurity from pg_class where oid = 'public.saved_views'::regclass");
    expect(cls.rows[0]?.relrowsecurity).toBe(true);
    expect(cls.rows[0]?.relforcerowsecurity).toBe(true);
    const priv = await pool.query(
      `select has_table_privilege('mycrm_app', 'saved_views', 'select') as s,
              has_table_privilege('mycrm_app', 'saved_views', 'insert') as i,
              has_table_privilege('mycrm_app', 'saved_views', 'update') as u,
              has_table_privilege('mycrm_app', 'saved_views', 'delete') as d`,
    );
    expect(priv.rows[0]).toEqual({ s: true, i: true, u: true, d: true });
    expect((await checkAuditCoverage(pool)).filter((m) => /saved_views/.test(m))).toEqual([]);
  });

  it("REC-50 another member, another workspace and no workspace see no views", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const m1 = a.member.user;
    const m2 = a.other.user;
    const own = await seedView(a.ws, m1, "Mine");
    const theirs = await seedView(a.ws, m2, "Theirs");
    await seedView(b.ws, b.member.user, "Elsewhere");
    const actor = { kind: "person" as const, id: m1 };

    const seen = await withWorkspace(pool, a.ws, async (c) => (await c.query("select id from saved_views")).rows, actor);
    expect(seen.map((r) => r.id)).toEqual([own]);

    const updated = await withWorkspace(
      pool,
      a.ws,
      async (c) => (await c.query("update saved_views set name = 'Hijacked' where id = $1", [theirs])).rowCount,
      actor,
    );
    expect(updated).toBe(0);
    expect((await pool.query("select name from saved_views where id = $1", [theirs])).rows).toEqual([{ name: "Theirs" }]);

    const forged = await withWorkspace(
      pool,
      a.ws,
      (c) => c.query("insert into saved_views (workspace_id, user_id, entity, name) values ($1, $2, 'contacts', 'Forged')", [a.ws, m2]),
      actor,
    ).then(
      () => null,
      (e: { code?: string }) => e.code,
    );
    expect(forged).toBe("42501");

    const unset = await withAppRole(pool, async (c) => (await c.query("select id from saved_views")).rows);
    expect(unset).toEqual([]);
  });

  it("REC-51 filters narrow each entity and a deleted id matches nothing", async () => {
    const { ws, member } = await newWorkspace();
    const acme = String((await pool.query("insert into companies (workspace_id, name, domain) values ($1, 'Acme', 'acme.test') returning id", [ws])).rows[0].id);
    await pool.query("insert into companies (workspace_id, name, domain) values ($1, 'Beta Ltd', 'beta.test')", [ws]);
    const gone = String((await pool.query("insert into companies (workspace_id, name) values ($1, 'Gone') returning id", [ws])).rows[0].id);
    await pool.query(
      "insert into contacts (workspace_id, first_name, email) select $1, 'C' || g, 'c' || g || '@x.test' from generate_series(1, 116) g",
      [ws],
    );
    await pool.query("insert into contacts (workspace_id, first_name, company_id) select $1, 'A' || g, $2 from generate_series(1, 3) g", [ws, acme]);
    await pool.query("insert into contacts (workspace_id, first_name, email) values ($1, 'Pct', '50%_off@x.test')", [ws]);
    await pool.query("delete from companies where id = $1", [gone]);
    const s1 = String((await pool.query("insert into pipeline_stages (workspace_id, name) values ($1, 'Lead') returning id", [ws])).rows[0].id);
    const s2 = String((await pool.query("insert into pipeline_stages (workspace_id, name) values ($1, 'Won') returning id", [ws])).rows[0].id);
    await pool.query("insert into deals (workspace_id, name, stage_id) values ($1, 'Alpha deal', $2), ($1, 'Beta deal', $2), ($1, 'Gamma', $3)", [ws, s1, s2]);

    expect((await table(member.cookie, "contacts", `?companyId=${acme}`)).rows).toHaveLength(3);
    const pct = await table(member.cookie, "contacts", `?q=${encodeURIComponent("50%_off")}`);
    expect(pct.rows).toHaveLength(1);
    // "c1_" would match c10..c19 if "_" were a wildcard; literally it matches no email
    expect((await table(member.cookie, "contacts", `?q=${encodeURIComponent("c1_")}`)).rows).toHaveLength(0);
    expect((await table(member.cookie, "contacts", `?q=${encodeURIComponent("%")}`)).rows).toHaveLength(1);
    expect((await table(member.cookie, "deals", `?stageId=${s1}`)).rows).toHaveLength(2);
    expect((await table(member.cookie, "deals", "?q=ALPHA")).rows).toHaveLength(1);
    expect((await table(member.cookie, "companies", "?q=acm")).rows).toHaveLength(1);

    const first = await table(member.cookie, "contacts", "?limit=100");
    expect(first.rows).toHaveLength(100);
    expect(first.next).not.toBeNull();
    const second = await table(member.cookie, "contacts", `?limit=100&cursor=${encodeURIComponent(String(first.next))}`);
    expect(second.rows).toHaveLength(20);
    expect(second.next).toBeNull();
    const expected = (
      await pool.query("select id from contacts where workspace_id = $1 order by created_at desc, id desc", [ws])
    ).rows.map((r) => String(r.id));
    expect([...first.rows, ...second.rows].map((r) => r.id)).toEqual(expected);

    const stale = await table(member.cookie, "contacts", `?companyId=${gone}`);
    expect(stale).toEqual({ rows: [], next: null });
  });

  it("REC-52 a member creates, lists, updates and deletes a view", async () => {
    const { ws, member, other } = await newWorkspace();
    await pool.query(
      `insert into saved_views (workspace_id, user_id, entity, name, created_at)
       select $1, $2, 'contacts', 'v' || g, now() - make_interval(mins => g + 1) from generate_series(1, 120) g`,
      [ws, member.user],
    );
    await seedView(ws, other.user, "Theirs");
    const stageId = randomUUID();

    const created = await call(member.cookie, "POST", "/records/views", {
      entity: "deals",
      name: "Open big",
      filters: { stageId, q: "big" },
    });
    expect(created.status).toBe(201);
    const view = (await created.json()) as SavedViewView;
    expect(view).toMatchObject({ entity: "deals", name: "Open big", filters: { stageId, q: "big" } });
    expect(JSON.stringify(view)).not.toContain("user_id");

    const p1 = await call(member.cookie, "GET", "/records/views?limit=100");
    expect(p1.status).toBe(200);
    const page1 = (await p1.json()) as Views;
    expect(page1.views).toHaveLength(100);
    expect(page1.views[0]?.id).toBe(view.id);
    const p2 = await call(member.cookie, "GET", `/records/views?limit=100&cursor=${encodeURIComponent(String(page1.next))}`);
    const page2 = (await p2.json()) as Views;
    expect(page2.views).toHaveLength(21);
    expect(page2.next).toBeNull();
    const ids = [...page1.views, ...page2.views].map((v) => v.id);
    expect(new Set(ids).size).toBe(121);
    expect([...page1.views, ...page2.views].some((v) => v.name === "Theirs")).toBe(false);

    const patched = await call(member.cookie, "PATCH", `/records/views/${view.id}`, { filters: { q: "small" }, name: "Open small" });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({ id: view.id, entity: "deals", name: "Open small", filters: { q: "small" } });

    expect((await call(member.cookie, "DELETE", `/records/views/${view.id}`)).status).toBe(204);

    const events = await auditOf(ws, view.id);
    expect(events.map((e) => e.operation)).toEqual(["insert", "update", "delete"]);
    for (const e of events) expect(e).toMatchObject({ actor_kind: "person", actor_id: member.user });
  });

  it("REC-52 duplicate names answer 409 and concurrent creates leave one view", async () => {
    const { ws, member } = await newWorkspace();
    await seedView(ws, member.user, "Hot");
    const cold = await seedView(ws, member.user, "Cold");

    const dup = await call(member.cookie, "POST", "/records/views", { entity: "contacts", name: "hot ", filters: {} });
    const rename = await call(member.cookie, "PATCH", `/records/views/${cold}`, { name: "HOT" });
    expect([dup.status, rename.status]).toEqual([409, 409]);
    expect(await dup.json()).toEqual({ error: "conflict" });
    expect((await pool.query("select name from saved_views where id = $1", [cold])).rows).toEqual([{ name: "Cold" }]);
    expect(await viewCount(ws, member.user, "Hot")).toBe(1);

    const deals = await call(member.cookie, "POST", "/records/views", { entity: "deals", name: "Hot", filters: {} });
    expect(deals.status).toBe(201);

    const actor = { kind: "person" as const, id: member.user };
    const insertWarm = () =>
      withWorkspace(
        pool,
        ws,
        (c) => c.query("insert into saved_views (workspace_id, user_id, entity, name) values ($1, $2, 'contacts', 'Warm')", [ws, member.user]),
        actor,
      );
    const settled = await Promise.allSettled([insertWarm(), insertWarm()]);
    expect(settled.filter((s) => s.status === "fulfilled")).toHaveLength(1);
    const failed = settled.find((s): s is PromiseRejectedResult => s.status === "rejected");
    expect((failed?.reason as { code?: string } | undefined)?.code).toBe("23505");
    expect(await viewCount(ws, member.user, "Warm")).toBe(1);
  });

  it("REC-52 another member's view and bad ids answer 404", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const theirs = await seedView(a.ws, a.other.user, "Theirs");
    const foreign = await seedView(b.ws, b.member.user, "Foreign");
    const missing = randomUUID();

    const answers: number[] = [];
    for (const id of [theirs, foreign, missing, "nope"]) {
      answers.push((await call(a.member.cookie, "PATCH", `/records/views/${id}`, { name: "Changed" })).status);
      answers.push((await call(a.member.cookie, "DELETE", `/records/views/${id}`)).status);
    }
    expect(answers).toEqual([404, 404, 404, 404, 404, 404, 404, 404]);
    const names = await pool.query("select name from saved_views where id = any($1) order by name", [[theirs, foreign]]);
    expect(names.rows).toEqual([{ name: "Foreign" }, { name: "Theirs" }]);
  });

  it("REC-53 a viewer can query and list but cannot save", async () => {
    const { ws, member, viewer } = await newWorkspace();
    const own = await seedView(ws, member.user, "Mine");
    const body = { entity: "contacts", name: "Viewer view", filters: {} };

    expect((await call(viewer.cookie, "GET", "/records/table/contacts")).status).toBe(200);
    expect((await call(viewer.cookie, "GET", "/records/views")).status).toBe(200);
    const writes = [
      await call(viewer.cookie, "POST", "/records/views", body),
      await call(viewer.cookie, "PATCH", `/records/views/${own}`, { name: "Changed" }),
      await call(viewer.cookie, "DELETE", `/records/views/${own}`),
    ];
    expect(writes.map((r) => r.status)).toEqual([403, 403, 403]);
    expect((await pool.query("select name from saved_views where workspace_id = $1", [ws])).rows).toEqual([{ name: "Mine" }]);

    const made = await call(member.cookie, "POST", "/records/views", { ...body, name: "Member view" });
    expect(made.status).toBe(201);
    expect((await made.json()) as Json).toMatchObject({ name: "Member view" });
  });
});
