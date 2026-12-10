import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type { AutonomySettingView } from "@mycrm/shared";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);
const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

describe.skipIf(!enabled)("autonomy settings routes (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const addUser = async (ws: string, role: "admin" | "member" | "viewer") => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, user, role]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return { user, cookie: made.cookie.split(";")[0] ?? "" };
  };

  const newWorkspace = async (plan = "free") => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name, plan) values ($1, 'Autonomy routes', $2)", [ws, plan]);
    return { ws, admin: await addUser(ws, "admin"), member: await addUser(ws, "member") };
  };

  // A pool whose clients reject any statement matching `fails`, so one read can fail while the rest work.
  const failing = (real: pg.Pool, fails: RegExp): pg.Pool =>
    new Proxy(real, {
      get(target, prop) {
        if (prop === "connect") {
          return async () => {
            const client = await target.connect();
            const run = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
            (client as unknown as { query: unknown }).query = (...args: unknown[]) =>
              typeof args[0] === "string" && fails.test(args[0]) ? Promise.reject(new Error("read failed")) : run(...args);
            return client;
          };
        }
        const value = Reflect.get(target, prop) as unknown;
        return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      },
    });

  const levelOf = async (ws: string, actionClass: string) =>
    (
      await pool.query<{ level: string }>("select level from autonomy_settings where workspace_id = $1 and action_class = $2", [
        ws,
        actionClass,
      ])
    ).rows[0]?.level;

  const auditCount = async (ws: string) =>
    Number(
      (
        await pool.query<{ n: number }>(
          "select count(*)::int as n from audit_events where workspace_id = $1 and table_name = 'autonomy_settings'",
          [ws],
        )
      ).rows[0]?.n,
    );

  const sendVia = (appPool: pg.Pool, method: string, cookie: string, body: unknown) =>
    createApp({ dbReady: async () => true, workspaces: { pool: appPool, session } }).request("/settings/autonomy", {
      method,
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  const send = (method: string, cookie: string | null, body?: unknown) =>
    createApp({ dbReady: async () => true, workspaces: { pool, session } }).request("/settings/autonomy", {
      method,
      headers: { ...(cookie ? { cookie } : {}), "content-type": "application/json" },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });

  const count = async (ws: string) =>
    Number(
      (await pool.query<{ n: number }>("select count(*)::int as n from autonomy_settings where workspace_id = $1", [ws]))
        .rows[0]?.n,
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

  it("DEC-06 every workspace member reads the settings", async () => {
    const { ws, admin, member } = await newWorkspace();
    const viewer = await addUser(ws, "viewer");
    expect((await send("PUT", admin.cookie, { actionClass: "merge", level: "off" })).status).toBe(200);

    for (const who of [admin, member, viewer]) {
      const got = await send("GET", who.cookie);
      expect(got.status).toBe(200);
      const { settings } = (await got.json()) as { settings: AutonomySettingView[] };
      expect(settings).toHaveLength(8);
      expect(settings.find((s) => s.actionClass === "merge")).toEqual({ actionClass: "merge", level: "off", source: "set" });
      expect(settings.filter((s) => s.actionClass !== "merge").every((s) => s.source === "default")).toBe(true);
      expect(settings.find((s) => s.actionClass === "delete")?.level).toBe("off");
      expect(settings.find((s) => s.actionClass === "read")?.level).toBe("do_silently");
    }

    expect((await send("GET", null)).status).toBe(401);
    expect((await send("PUT", viewer.cookie, { actionClass: "merge", level: "suggest" })).status).toBe(403);
  });

  it("DEC-07 a member cannot change a level", async () => {
    const { ws, member } = await newWorkspace();
    const res = await send("PUT", member.cookie, { actionClass: "merge", level: "off" });
    expect(res.status).toBe(403);
    expect(await count(ws)).toBe(0);
  });

  it("DEC-08 bad bodies and a higher external send level write nothing", async () => {
    const { ws, admin } = await newWorkspace();
    const bad = [{}, { actionClass: "merge", level: 3 }, { actionClass: "shred", level: "off" }, "{not json"];
    for (const body of bad) {
      const res = await send("PUT", admin.cookie, body);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: "invalid_request" });
    }
    const plan = await send("PUT", admin.cookie, { actionClass: "external_send", level: "do_and_tell" });
    expect(plan.status).toBe(400);
    expect(await plan.json()).toMatchObject({ error: "exceeds_plan" });
    expect(await count(ws)).toBe(0);
  });

  it("PLN-13 free refuses do_silently and pro accepts it", async () => {
    const free = await newWorkspace("free");
    const pro = await newWorkspace("pro");
    const auditBefore = await auditCount(free.ws);

    const refused = await send("PUT", free.admin.cookie, { actionClass: "merge", level: "do_silently" });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: "plan_limit" });
    expect(await count(free.ws)).toBe(0);
    expect(await auditCount(free.ws)).toBe(auditBefore);

    const accepted = await send("PUT", pro.admin.cookie, { actionClass: "merge", level: "do_silently" });
    expect(accepted.status).toBe(200);
    expect(await levelOf(pro.ws, "merge")).toBe("do_silently");
  });

  it("PLN-14 lowering is always allowed and needs no plan read", async () => {
    const { ws, admin } = await newWorkspace("free");
    await pool.query("insert into autonomy_settings (workspace_id, action_class, level) values ($1, 'merge', 'do_silently')", [ws]);
    const broken = failing(pool, /select plan from workspaces/i);

    for (const level of ["suggest", "do_and_tell", "off"]) {
      const res = await sendVia(broken, "PUT", admin.cookie, { actionClass: "merge", level });
      expect(res.status, level).toBe(200);
      expect(await levelOf(ws, "merge")).toBe(level);
    }
  });

  it("PLN-15 an unreadable plan answers 503", async () => {
    const { ws, admin } = await newWorkspace("pro");
    const broken = failing(pool, /select plan from workspaces/i);

    const res = await sendVia(broken, "PUT", admin.cookie, { actionClass: "merge", level: "do_silently" });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "unavailable" });
    expect(await count(ws)).toBe(0);
  });
});
