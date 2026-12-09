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

describe.skipIf(!enabled)("custom field definitions (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const addUser = async (ws: string, role: "admin" | "member") => {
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
    await pool.query("insert into workspaces (id, name) values ($1, 'Custom definitions')", [ws]);
    return { ws, admin: await addUser(ws, "admin") };
  };

  const call = (cookie: string, method: string, path: string, body?: unknown) =>
    createApp({ dbReady: async () => true, workspaces: { pool, session } }).request(path, {
      method,
      headers: { cookie, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  const definitions = async (ws: string, object?: string) =>
    (
      await pool.query(
        "select id, object, key, label, type from custom_field_definitions where workspace_id = $1 and ($2::text is null or object = $2)",
        [ws, object ?? null],
      )
    ).rows as { id: string; object: string; key: string; label: string; type: string }[];
  const valueCount = async (ws: string) =>
    Number((await pool.query("select count(*)::int as n from custom_field_values where workspace_id = $1", [ws])).rows[0].n);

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

  it("CUS-02 creating, a duplicate and two concurrent creates", async () => {
    const { ws, admin } = await newWorkspace();
    const first = await call(admin.cookie, "POST", "/customisation/fields", { object: "contacts", key: " Renewal_Date ", label: "Renewal date", type: "date" });
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({ key: "renewal_date", object: "contacts", type: "date" });

    const again = await call(admin.cookie, "POST", "/customisation/fields", { object: "contacts", key: "renewal_date", label: "Other", type: "date" });
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: "duplicate" });

    const body = { object: "deals", key: "tier", label: "Tier", type: "text" };
    const pair = await Promise.all([call(admin.cookie, "POST", "/customisation/fields", body), call(admin.cookie, "POST", "/customisation/fields", body)]);
    expect(pair.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await definitions(ws, "deals")).toHaveLength(1);
    expect(await definitions(ws, "contacts")).toHaveLength(1);
  });

  it("CUS-02 invalid definitions answer 400 and the cap answers 409", async () => {
    const { ws, admin } = await newWorkspace();
    await pool.query(
      `insert into custom_field_definitions (workspace_id, object, key, label, type)
       select $1, 'companies', 'f' || g, 'Field ' || g, 'text' from generate_series(1, 50) g`,
      [ws],
    );
    const before = await definitions(ws);
    expect(before).toHaveLength(50);

    const post = (body: unknown) => call(admin.cookie, "POST", "/customisation/fields", body);
    const ok = { object: "contacts", key: "region", label: "Region", type: "text" };
    const bad: Json[] = [
      { ...ok, object: "tasks" },
      { ...ok, key: "Bad Key!" },
      { ...ok, key: "email" },
      { ...ok, key: "pick", type: "choice" },
      { ...ok, key: "note", choices: ["a"] },
      { ...ok, key: "blank", label: "   " },
    ];
    for (const body of bad) {
      const res = await post(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await res.json()).toMatchObject({ error: "invalid_request" });
    }
    const over = await post({ object: "companies", key: "extra", label: "Extra", type: "text" });
    expect(over.status).toBe(409);
    expect(await over.json()).toMatchObject({ error: "limit_reached" });
    expect(await definitions(ws)).toHaveLength(50);
  });

  it("CUS-04 delete asks for the key, then removes the definition and its values", async () => {
    const { ws, admin } = await newWorkspace();
    const created = await call(admin.cookie, "POST", "/customisation/fields", { object: "deals", key: "tier", label: "Tier", type: "text" });
    const def = (await created.json()) as { id: string };
    for (const name of ["Deal one", "Deal two"]) {
      const deal = (await pool.query("insert into deals (workspace_id, name) values ($1, $2) returning id", [ws, name])).rows[0] as { id: string };
      await pool.query(
        "insert into custom_field_values (workspace_id, definition_id, record_id, value, updated_by) values ($1, $2, $3, 'gold', $4)",
        [ws, def.id, deal.id, admin.user],
      );
    }
    expect(await valueCount(ws)).toBe(2);

    for (const body of [undefined, { confirmKey: "other" }]) {
      const res = await call(admin.cookie, "DELETE", `/customisation/fields/${def.id}`, body);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: "confirmation_required" });
      expect(await definitions(ws)).toHaveLength(1);
      expect(await valueCount(ws)).toBe(2);
    }

    const done = await call(admin.cookie, "DELETE", `/customisation/fields/${def.id}`, { confirmKey: "tier" });
    expect(done.status).toBe(204);
    expect(await definitions(ws)).toHaveLength(0);
    expect(await valueCount(ws)).toBe(0);

    expect((await call(admin.cookie, "DELETE", "/customisation/fields/not-a-uuid", { confirmKey: "tier" })).status).toBe(404);
  });
});
