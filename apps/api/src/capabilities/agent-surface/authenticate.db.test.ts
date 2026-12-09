import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadSessionConfig } from "../workspaces";
import { authenticateAgentToken } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);
const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

describe.skipIf(!enabled)("agent token authentication (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const owner = async (sql: string, params: unknown[]) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      const r = await c.query(sql, params);
      await c.query("commit");
      return r;
    } catch (err) {
      await c.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  };

  const newMember = async (ws: string) => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await owner(
      "insert into workspace_members (workspace_id, user_id, role, created_at) values ($1, $2, 'member', now() - interval '10 days')",
      [ws, user],
    );
    return user;
  };

  // a token whose secret the test knows; the stored hash is the keyed HMAC of the secret
  const issue = async (
    ws: string,
    user: string,
    when: { created?: string; expires?: string; revoked?: boolean } = {},
  ) => {
    const secret = `mcrm_at_${randomBytes(32).toString("base64url")}`;
    const hash = createHmac("sha256", session.secret).update(`agent-token:${secret}`).digest("hex");
    const r = await owner(
      `insert into agent_tokens (workspace_id, user_id, name, scopes, token_hash, prefix, created_at, expires_at, revoked_at)
       values ($1, $2, 'agent', array['read', 'draft'], $3, $4, now() - $5::interval, now() + $6::interval,
               case when $7::boolean then now() - interval '1 minute' end) returning id`,
      [ws, user, hash, secret.slice(0, 12), when.created ?? "1 hour", when.expires ?? "1 day", when.revoked ?? false],
    );
    return { secret, id: r.rows[0].id as string };
  };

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

  it("AGT-05 only a live token authenticates", async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Agent auth')", [ws]);
    const owner1 = await newMember(ws);
    const leaver = await newMember(ws);
    const returner = await newMember(ws);

    const live = await issue(ws, owner1);
    const revoked = await issue(ws, owner1, { revoked: true });
    // created 2 days ago and expired 1 day ago: expires_at (now - 1 day) is after created_at (now - 2 days)
    const expired = await issue(ws, owner1, { created: "2 days", expires: "-1 day" });
    const left = await issue(ws, leaver);
    const readded = await issue(ws, returner);

    await owner("delete from workspace_members where workspace_id = $1 and user_id = $2", [ws, leaver]);
    await owner("delete from workspace_members where workspace_id = $1 and user_id = $2", [ws, returner]);
    await owner("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, returner]);

    const ok = await authenticateAgentToken(pool, live.secret, session);
    expect(ok.kind).toBe("ok");
    if (ok.kind === "ok") {
      expect(ok.workspaceId).toBe(ws);
      expect(ok.userId).toBe(owner1);
      expect([...ok.scopes].sort()).toEqual(["draft", "read"]);
      expect(ok.actor).toEqual({ kind: "agent_token", tokenId: live.id });
    }

    for (const dead of [revoked, expired, left, readded]) {
      expect(await authenticateAgentToken(pool, dead.secret, session)).toEqual({ kind: "invalid" });
    }
    expect(await authenticateAgentToken(pool, `mcrm_at_${randomBytes(32).toString("base64url")}`, session)).toEqual({
      kind: "invalid",
    });
    expect(await authenticateAgentToken(pool, "", session)).toEqual({ kind: "invalid" });
    expect(await authenticateAgentToken(pool, live.secret, loadSessionConfig({ SESSION_SECRET: "u".repeat(40), PUBLIC_URL: "http://localhost:8090" }))).toEqual({
      kind: "invalid",
    });

    const broken = {
      connect: async () => {
        throw new Error("database is down");
      },
      query: async () => {
        throw new Error("database is down");
      },
    } as unknown as pg.Pool;
    expect(await authenticateAgentToken(broken, live.secret, session)).toEqual({ kind: "unavailable" });
  });
});
