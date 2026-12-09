import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";
import { readPlaybook } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

type Version = { section: string; version: number; body: string; source: string };

describe.skipIf(!enabled)("playbook memory (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];
  const app = () => createApp({ dbReady: async () => true, workspaces: { pool, session }, memory: { pool } });

  const newAdmin = async (wsId?: string) => {
    const ws = wsId ?? randomUUID();
    const user = randomUUID();
    if (!wsId) {
      workspaces.push(ws);
      await pool.query("insert into workspaces (id, name) values ($1, 'Playbook')", [ws]);
    }
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'admin')", [ws, user]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return { ws, user, cookie: made.cookie.split(";")[0] ?? "" };
  };

  const save = (cookie: string, section: string, body: string, expectedVersion: number) =>
    app().request(`/playbook/${section}`, {
      method: "PUT",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ body, expectedVersion }),
    });

  const versions = async (ws: string) =>
    (
      await pool.query("select section, version, body, source from playbook_versions where workspace_id = $1 order by section, version", [ws])
    ).rows as Version[];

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

  it("MEM-40 saving twice keeps both versions", async () => {
    const { ws, cookie } = await newAdmin();
    expect((await save(cookie, "audience", " Dentists ", 0)).status).toBe(200);
    expect((await save(cookie, "audience", "Dentists and vets", 1)).status).toBe(200);

    expect(await versions(ws)).toEqual([
      { section: "audience", version: 1, body: "Dentists", source: "person" },
      { section: "audience", version: 2, body: "Dentists and vets", source: "person" },
    ]);
    const read = await withWorkspace(pool, ws, (c) => readPlaybook(c));
    expect(read.audience).toMatchObject({ version: 2, body: "Dentists and vets" });

    await expect(withWorkspace(pool, ws, (c) => c.query("update playbook_versions set body = 'x'"))).rejects.toMatchObject({ code: "42501" });
    await expect(withWorkspace(pool, ws, (c) => c.query("delete from playbook_versions"))).rejects.toMatchObject({ code: "42501" });
    expect(await versions(ws)).toHaveLength(2);
  });

  it("MEM-41 a stale save is refused and two concurrent saves leave one version", async () => {
    const a = await newAdmin();
    const b = await newAdmin(a.ws);
    expect((await save(a.cookie, "approach", "Demo first", 0)).status).toBe(200);

    const [r1, r2] = await Promise.all([save(a.cookie, "approach", "Call first", 1), save(b.cookie, "approach", "Email first", 1)]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);
    const winner = r1.status === 200 ? r1 : r2;
    const loser = r1.status === 200 ? r2 : r1;
    expect(JSON.stringify(await winner.json())).toContain("2");
    const refused = await loser.json();
    expect(refused).toMatchObject({ error: "version_conflict" });
    expect(JSON.stringify(refused)).not.toMatch(/Call first|Email first|Demo first/);

    const later = await save(a.cookie, "approach", "Phone first", 1);
    expect(later.status).toBe(409);
    expect(JSON.stringify(await later.json())).not.toContain("Phone first");

    expect((await versions(a.ws)).map((v) => v.version)).toEqual([1, 2]);
  });

  it("MEM-41 saving the same text again writes nothing", async () => {
    const { ws, cookie } = await newAdmin();
    expect((await save(cookie, "approach", "Demo first", 0)).status).toBe(200);
    const res = await save(cookie, "approach", "Demo first", 1);
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).toContain("1");
    expect(await versions(ws)).toHaveLength(1);
  });

  it("MEM-46 reads current entries and fails closed", async () => {
    const a = await newAdmin();
    const b = await newAdmin();
    expect((await save(a.cookie, "audience", "Dentists", 0)).status).toBe(200);
    expect((await save(a.cookie, "audience", "Dentists and vets", 1)).status).toBe(200);
    expect((await save(b.cookie, "approach", "Other workspace secret", 0)).status).toBe(200);

    const read = await withWorkspace(pool, a.ws, (c) => readPlaybook(c));
    expect(read.audience).toMatchObject({ version: 2, body: "Dentists and vets" });
    expect(read.approach).toBeNull();
    expect(read.stages).toBeNull();

    const failing = { query: async () => Promise.reject(new Error("db down")) } as unknown as pg.PoolClient;
    await expect(readPlaybook(failing)).rejects.toThrow(/playbook_unavailable/);
  });
});
