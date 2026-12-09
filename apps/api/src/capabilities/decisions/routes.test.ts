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

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Autonomy routes')", [ws]);
    return { ws, admin: await addUser(ws, "admin"), member: await addUser(ws, "member") };
  };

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
});
