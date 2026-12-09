import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";

export const url = process.env.DATABASE_URL;
export const enabled = Boolean(url) || Boolean(process.env.CI);

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

export type NewContactRow = {
  first: string;
  last?: string | null;
  email?: string | null;
  phone?: string | null;
  title?: string | null;
  companyId?: string | null;
  ageMinutes?: number;
  id?: string;
};

export type Member = { user: string; cookie: string };

export function useMergeDb() {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];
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

  const addUser = async (ws: string, role: "member" | "viewer"): Promise<Member> => {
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
    await pool.query("insert into workspaces (id, name) values ($1, 'Merge')", [ws]);
    return { ws, member: await addUser(ws, "member"), viewer: await addUser(ws, "viewer") };
  };

  const contact = async (ws: string, c: NewContactRow): Promise<string> =>
    String(
      (
        await pool.query(
          `insert into contacts (id, workspace_id, first_name, last_name, email, phone, title, company_id, created_at)
           values (coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, now() - make_interval(mins => $9::int)) returning id`,
          [c.id ?? null, ws, c.first, c.last ?? null, c.email ?? null, c.phone ?? null, c.title ?? null, c.companyId ?? null, c.ageMinutes ?? 0],
        )
      ).rows[0].id,
    );

  const company = async (ws: string, name: string): Promise<string> =>
    String((await pool.query("insert into companies (workspace_id, name) values ($1, $2) returning id", [ws, name])).rows[0].id);

  // the pair key needs contact_a < contact_b
  const suggestion = async (
    ws: string,
    x: string,
    y: string,
    o: { status?: "pending" | "rejected"; score?: number; reason?: string; ageMinutes?: number } = {},
  ): Promise<string> => {
    const [a, b] = x < y ? [x, y] : [y, x];
    return String(
      (
        await pool.query(
          `insert into merge_suggestions (workspace_id, contact_a, contact_b, score, reason, status, decided_at, created_at)
           values ($1, $2, $3, $4, $5, $6, case when $6 = 'rejected' then now() end, now() - make_interval(mins => $7::int)) returning id`,
          [ws, a, b, o.score ?? 95, o.reason ?? "same_email", o.status ?? "pending", o.ageMinutes ?? 0],
        )
      ).rows[0].id,
    );
  };

  const call = (cookie: string | null, method: string, path: string, body?: unknown, p: pg.Pool = pool) =>
    createApp({ dbReady: async () => true, workspaces: { pool: p, session } }).request(path, {
      method,
      headers: { ...(cookie ? { cookie } : {}), "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  return { pool: () => pool, addUser, newWorkspace, contact, company, suggestion, call };
}

export type MergeDb = ReturnType<typeof useMergeDb>;

export const sqlState = (e: unknown): string | undefined => (e as { code?: string }).code;
