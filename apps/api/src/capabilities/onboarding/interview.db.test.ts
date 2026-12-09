import { randomUUID } from "node:crypto";
import { createAiRouter } from "@mycrm/ai";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

describe.skipIf(!enabled)("pipeline interview apply (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  // apply never calls the model
  const ai = createAiRouter({
    resolveProvider: () => Promise.reject(new Error("no model in apply")),
    budgetGate: { check: (_ws, t) => Promise.resolve({ allow: true, tier: t.tier }) },
    recorders: [],
  });
  const appOn = (p: pg.Pool = pool) =>
    createApp({ dbReady: async () => true, workspaces: { pool: p, session }, onboarding: { pool: p, ai }, memory: { pool: p } });

  const newWorkspace = async () => {
    const ws = randomUUID();
    const user = randomUUID();
    workspaces.push(ws);
    users.push(user);
    await pool.query("insert into workspaces (id, name) values ($1, 'Interview')", [ws]);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'admin')", [ws, user]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return { ws, user, cookie: made.cookie.split(";")[0] ?? "" };
  };

  const apply = (cookie: string, body: unknown, app = appOn()) =>
    app.request("/onboarding/pipeline-interview/apply", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  const stagesOf = async (ws: string) =>
    (await pool.query("select name, position from pipeline_stages where workspace_id = $1 order by position", [ws])).rows as {
      name: string;
      position: number;
    }[];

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

  it("ONB-43 an insert failure on apply rolls everything back", async () => {
    const { ws, cookie } = await newWorkspace();
    // a real database failure: inserting the name Won into this workspace raises
    const fn = `onb43_fail_${ws.replaceAll("-", "")}`;
    await pool.query(
      `create function ${fn}() returns trigger language plpgsql as $$
       begin
         if new.workspace_id = '${ws}' and new.name = 'Won' then raise exception 'insert failed'; end if;
         return new;
       end $$`,
    );
    await pool.query(`create trigger ${fn} before insert on pipeline_stages for each row execute function ${fn}()`);
    try {
      const res = await apply(cookie, { stages: ["Lead", "Quote", "Won", "Lost"] });
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "unavailable" });
    } finally {
      await pool.query(`drop trigger ${fn} on pipeline_stages`);
      await pool.query(`drop function ${fn}()`);
    }
    expect(await stagesOf(ws)).toEqual([]);
    const audit = await pool.query("select count(*)::int as n from audit_events where workspace_id = $1 and table_name = 'pipeline_stages'", [ws]);
    expect(audit.rows[0].n).toBe(0);
  });

  it("ONB-44 names are stored trimmed, in order and audited", async () => {
    const { ws, user, cookie } = await newWorkspace();
    const res = await apply(cookie, { stages: [" Lead ", "Quote", "Won"] });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { stages: { name: string; position: number }[] };
    expect(body.stages.map((s) => [s.name, s.position])).toEqual([["Lead", 0], ["Quote", 1], ["Won", 2]]);
    expect(await stagesOf(ws)).toEqual([
      { name: "Lead", position: 0 },
      { name: "Quote", position: 1 },
      { name: "Won", position: 2 },
    ]);
    const audit = (
      await pool.query(
        "select operation, actor_kind, actor_id from audit_events where workspace_id = $1 and table_name = 'pipeline_stages'",
        [ws],
      )
    ).rows as { operation: string; actor_kind: string; actor_id: string }[];
    expect(audit).toHaveLength(3);
    for (const e of audit) expect(e).toMatchObject({ operation: "insert", actor_kind: "person", actor_id: user });
  });

  it("ONB-44 another workspace's stages neither block nor receive the write", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    await pool.query("insert into pipeline_stages (workspace_id, name, position) values ($1, 'Lead', 0)", [b.ws]);
    const res = await apply(a.cookie, { stages: ["Lead", "Won"], workspaceId: b.ws, workspace_id: b.ws });
    expect(res.status).toBe(201);
    expect((await stagesOf(a.ws)).map((s) => s.name)).toEqual(["Lead", "Won"]);
    expect((await stagesOf(b.ws)).map((s) => s.name)).toEqual(["Lead"]);
  });

  it("ONB-45 existing stages block apply", async () => {
    const { ws, cookie } = await newWorkspace();
    const stage = String(
      (await pool.query("insert into pipeline_stages (workspace_id, name, position) values ($1, 'New', 0) returning id", [ws])).rows[0].id,
    );
    const deal = String(
      (await pool.query("insert into deals (workspace_id, name, stage_id) values ($1, 'Big', $2) returning id", [ws, stage])).rows[0].id,
    );
    const res = await apply(cookie, { stages: ["Lead", "Won"] });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "stages_exist" });
    expect((await stagesOf(ws)).map((s) => s.name)).toEqual(["New"]);
    expect((await pool.query("select stage_id from deals where id = $1", [deal])).rows[0].stage_id).toBe(stage);
  });

  it("ONB-45 two concurrent applies leave one list", async () => {
    const { ws, cookie } = await newWorkspace();
    const first = ["Lead", "Quote", "Won"];
    const second = ["Intro", "Demo", "Closed"];
    const [r1, r2] = await Promise.all([apply(cookie, { stages: first }), apply(cookie, { stages: second })]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    const winner = r1.status === 201 ? first : second;
    expect((await stagesOf(ws)).map((s) => s.name)).toEqual(winner);
  });

  const playbookOf = async (ws: string) =>
    (await pool.query("select section, version, body, source from playbook_versions where workspace_id = $1", [ws])).rows as {
      section: string;
      version: number;
      body: string;
      source: string;
    }[];

  it("MEM-45 apply seeds version 1 and a failed seed rolls back", async () => {
    const ok = await newWorkspace();
    const res = await apply(ok.cookie, { stages: [" Lead ", "Quote", "Won"] });
    expect(res.status).toBe(201);
    expect(await playbookOf(ok.ws)).toEqual([{ section: "stages", version: 1, body: "Lead\nQuote\nWon", source: "seed" }]);

    const bad = await newWorkspace();
    // a real database failure: inserting a playbook row into this workspace raises
    const fn = `mem45_fail_${bad.ws.replaceAll("-", "")}`;
    await pool.query(
      `create function ${fn}() returns trigger language plpgsql as $$
       begin
         if new.workspace_id = '${bad.ws}' then raise exception 'seed failed'; end if;
         return new;
       end $$`,
    );
    await pool.query(`create trigger ${fn} before insert on playbook_versions for each row execute function ${fn}()`);
    try {
      const failed = await apply(bad.cookie, { stages: ["Lead", "Quote", "Won"] });
      expect(failed.status).toBe(503);
      expect(await failed.json()).toEqual({ error: "unavailable" });
    } finally {
      await pool.query(`drop trigger ${fn} on playbook_versions`);
      await pool.query(`drop function ${fn}()`);
    }
    expect(await stagesOf(bad.ws)).toEqual([]);
    expect(await playbookOf(bad.ws)).toEqual([]);
  });

  it("MEM-45 a refused apply seeds nothing", async () => {
    const { ws, cookie } = await newWorkspace();
    await pool.query("insert into pipeline_stages (workspace_id, name, position) values ($1, 'New', 0)", [ws]);
    const res = await apply(cookie, { stages: ["Lead", "Won"] });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "stages_exist" });
    expect(await playbookOf(ws)).toEqual([]);
  });
});
