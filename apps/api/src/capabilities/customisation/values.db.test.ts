import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { evidenceTx } from "../evidence";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);
const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

type Def = { object: string; key: string; label: string; type: string; choices?: string[] };
const DEFS: Def[] = [
  { object: "contacts", key: "notes", label: "Notes", type: "text" },
  { object: "contacts", key: "seats", label: "Seats", type: "number" },
  { object: "contacts", key: "renewal", label: "Renewal", type: "date" },
  { object: "contacts", key: "plan", label: "Plan", type: "choice", choices: ["basic", "pro"] },
];

describe.skipIf(!enabled)("custom field values (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];
  const triggers: string[] = [];

  const addUser = async (ws: string, role: "admin" | "member" | "viewer") => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, user, role]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return { user, cookie: made.cookie.split(";")[0] ?? "" };
  };

  const call = (cookie: string, method: string, path: string, body?: unknown) =>
    createApp({ dbReady: async () => true, workspaces: { pool, session } }).request(path, {
      method,
      headers: { cookie, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  const setup = async (defs: Def[] = DEFS) => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Custom values')", [ws]);
    const admin = await addUser(ws, "admin");
    const member = await addUser(ws, "member");
    const viewer = await addUser(ws, "viewer");
    for (const d of defs) {
      const res = await call(admin.cookie, "POST", "/customisation/fields", d);
      if (res.status !== 201) throw new Error(`definition ${d.key} failed: ${res.status}`);
    }
    return { ws, admin, member, viewer };
  };

  const contact = async (ws: string, name = "Ada") =>
    String((await pool.query("insert into contacts (workspace_id, first_name) values ($1, $2) returning id", [ws, name])).rows[0].id);

  const put = (cookie: string, object: string, id: string, key: string, value: unknown) =>
    call(cookie, "PUT", `/customisation/values/${object}/${id}/${key}`, { value });

  const stored = async (ws: string, recordId: string) =>
    Object.fromEntries(
      (
        await pool.query(
          `select d.key, v.value, v.updated_by from custom_field_values v join custom_field_definitions d on d.id = v.definition_id
           where v.workspace_id = $1 and v.record_id = $2`,
          [ws, recordId],
        )
      ).rows.map((r: { key: string; value: string; updated_by: string }) => [r.key, r]),
    ) as Record<string, { value: string; updated_by: string }>;

  const edits = async (ws: string, recordId: string) =>
    (
      await pool.query(
        "select field, value, edited_by from person_edits where workspace_id = $1 and record_id = $2 and field like 'custom.%' order by created_at, id",
        [ws, recordId],
      )
    ).rows as { field: string; value: string | null; edited_by: string }[];

  const valueRows = async (ws: string) =>
    Number((await pool.query("select count(*)::int as n from custom_field_values where workspace_id = $1", [ws])).rows[0].n);

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
  });

  afterAll(async () => {
    if (!pool) return;
    for (const t of triggers) {
      await pool.query(`drop trigger if exists ${t} on person_edits`);
      await pool.query(`drop function if exists ${t}()`);
    }
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.query("delete from users where id = any($1)", [users]);
    await pool.end();
  });

  it("CUS-05 each type stores a valid value, replaces it and clears it, recording a person edit each time", async () => {
    const { ws, member } = await setup();
    const id = await contact(ws);
    for (const [key, value] of [["notes", "Hello "], ["seats", "12.5"], ["renewal", "2026-02-28"], ["plan", "pro"]] as const) {
      const res = await put(member.cookie, "contacts", id, key, value);
      expect(res.status, key).toBe(200);
    }
    expect((await put(member.cookie, "contacts", id, "seats", "20")).status).toBe(200);
    expect((await put(member.cookie, "contacts", id, "notes", null)).status).toBe(200);

    const rows = await stored(ws, id);
    expect(Object.keys(rows).sort()).toEqual(["plan", "renewal", "seats"]);
    expect(rows.seats).toMatchObject({ value: "20", updated_by: member.user });
    expect(rows.renewal).toMatchObject({ value: "2026-02-28", updated_by: member.user });
    expect(rows.plan).toMatchObject({ value: "pro", updated_by: member.user });

    const made = await edits(ws, id);
    expect(made).toHaveLength(6);
    expect(made.every((e) => e.edited_by === member.user)).toBe(true);
    expect(made.filter((e) => e.field === "custom.seats").map((e) => e.value)).toEqual(["12.5", "20"]);
    expect(made.filter((e) => e.field === "custom.notes").map((e) => e.value)).toEqual(["Hello", null]);

    const winner = await withWorkspace(pool, ws, (c) =>
      evidenceTx(c).getWinningValue(ws, { recordTable: "contacts", recordId: id, field: "custom.seats" }),
    );
    expect(winner).toMatchObject({ value: "20", source: "person" });
  });

  it("CUS-06 bad values, bad targets and a failed person edit write nothing", async () => {
    const { ws, member } = await setup();
    const other = await setup([]);
    const id = await contact(ws);
    const foreign = await contact(other.ws, "Grace");
    const invalid: [string, unknown][] = [
      ["seats", "abc"],
      ["seats", "1e3"],
      ["renewal", "2026-02-30"],
      ["plan", "gold"],
      ["notes", ""],
      ["notes", "x".repeat(1001)],
    ];
    for (const [key, value] of invalid) {
      const res = await put(member.cookie, "contacts", id, key, value);
      expect(res.status, `${key}=${String(value).slice(0, 8)}`).toBe(400);
      expect(await res.json()).toMatchObject({ error: "invalid_request" });
    }
    const missing: Response[] = [
      await put(member.cookie, "contacts", id, "unknown", "x"),
      await put(member.cookie, "contacts", foreign, "seats", "1"),
      await put(member.cookie, "contacts", randomUUID(), "seats", "1"),
      await put(member.cookie, "contacts", "not-a-uuid", "seats", "1"),
      await put(member.cookie, "tasks", id, "seats", "1"),
    ];
    for (const res of missing) {
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({ error: "not_found" });
    }

    const trigger = `cus_fail_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
    triggers.push(trigger);
    await pool.query(
      `create function ${trigger}() returns trigger language plpgsql as $$
       begin if new.workspace_id = '${ws}' then raise exception 'forced person edit failure'; end if; return new; end $$`,
    );
    await pool.query(`create trigger ${trigger} before insert on person_edits for each row execute function ${trigger}()`);
    const failed = await put(member.cookie, "contacts", id, "seats", "5");
    expect(failed.status).toBe(503);
    expect(await failed.json()).toMatchObject({ error: "unavailable" });

    expect(await valueRows(ws)).toBe(0);
    expect(await valueRows(other.ws)).toBe(0);
    expect(await edits(ws, id)).toEqual([]);
    expect(await edits(other.ws, foreign)).toEqual([]);
  });

  it("CUS-07 the read merges definitions and values", async () => {
    const { ws, member, viewer } = await setup([
      { object: "contacts", key: "seats", label: "Seats", type: "number" },
      { object: "contacts", key: "plan", label: "Plan", type: "choice", choices: ["basic", "pro"] },
      { object: "deals", key: "tier", label: "Tier", type: "text" },
    ]);
    const id = await contact(ws);
    expect((await put(member.cookie, "contacts", id, "seats", "7")).status).toBe(200);

    const res = await call(viewer.cookie, "GET", `/customisation/values/contacts/${id}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = (await res.json()) as unknown;
    const list = (Array.isArray(body) ? body : ((body as { fields?: unknown[] }).fields ?? [])) as { key: string; value: string | null }[];
    expect(list.map((f) => [f.key, f.value])).toEqual([["seats", "7"], ["plan", null]]);

    expect((await call(viewer.cookie, "GET", `/customisation/values/contacts/${randomUUID()}`)).status).toBe(404);
  });
});
