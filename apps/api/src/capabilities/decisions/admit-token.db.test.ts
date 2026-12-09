import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withWorkspace } from "../workspaces";
import { admit } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

type Scope = "read" | "draft" | "write" | "send";

describe.skipIf(!enabled)("admission for agent tokens (database)", () => {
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

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Admit tokens')", [ws]);
    return ws;
  };
  // memberships are 10 days old so tokens created now are not older than their owner's membership
  const addAdmin = async (ws: string) => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await owner(
      "insert into workspace_members (workspace_id, user_id, role, created_at) values ($1, $2, 'admin', now() - interval '10 days')",
      [ws, user],
    );
    return user;
  };
  const issue = async (ws: string, user: string, scopes: Scope[], when: { created?: string; expires?: string } = {}) => {
    const r = await owner(
      `insert into agent_tokens (workspace_id, user_id, name, scopes, token_hash, prefix, created_at, expires_at)
       values ($1, $2, 'agent', $3, $4, 'mcrm_at_test', now() - $5::interval, now() + $6::interval) returning id`,
      [ws, user, scopes, randomUUID(), when.created ?? "1 hour", when.expires ?? "1 day"],
    );
    return r.rows[0].id as string;
  };

  // the token actor goes to admit, the workspace transaction runs as an agent with the same token id
  const run = (ws: string, tokenId: string, actionClass: string, txActorId: string = tokenId) =>
    withWorkspace(
      pool,
      ws,
      (c) => admit(c, { workspaceId: ws, actor: { kind: "agent_token", tokenId }, actionClass }),
      { kind: "agent", id: txActorId },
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

  it("AGT-06 scopes gate the classes", async () => {
    const ws = await newWorkspace();
    const admin = await addAdmin(ws);
    // default levels: read do_silently (run), internal_write do_and_tell (run), merge suggest (propose), external_send capped at suggest (propose)
    const granted: Record<Scope, { actionClass: string; decision: string }> = {
      read: { actionClass: "read", decision: "run" },
      draft: { actionClass: "internal_write", decision: "run" },
      write: { actionClass: "merge", decision: "propose" },
      send: { actionClass: "external_send", decision: "propose" },
    };
    const classes = ["read", "internal_write", "merge", "external_send", "delete"];

    for (const scope of Object.keys(granted) as Scope[]) {
      const token = await issue(ws, admin, [scope]);
      for (const actionClass of classes) {
        const answer = await run(ws, token, actionClass);
        if (granted[scope].actionClass === actionClass) {
          expect(answer, `${scope} token for ${actionClass}`).toMatchObject({ decision: granted[scope].decision });
        } else {
          expect(answer, `${scope} token for ${actionClass}`).toMatchObject({ decision: "refuse", reason: "scope" });
        }
      }
    }

    const all = await issue(ws, admin, ["read", "draft", "write", "send"]);
    expect(await run(ws, all, "delete")).toMatchObject({ decision: "refuse", reason: "scope" });
    expect(await run(ws, all, "settings")).toMatchObject({ decision: "refuse", reason: "scope" });

    const stranger = randomUUID();
    expect(await run(ws, stranger, "read")).toMatchObject({ decision: "refuse", reason: "token_invalid" });
    const readOnly = await issue(ws, admin, ["read"]);
    expect(await run(ws, readOnly, "read", randomUUID())).toMatchObject({ decision: "refuse", reason: "token_invalid" });
  });

  it("AGT-07 owner role and token state apply at once", async () => {
    const ws = await newWorkspace();
    const admin = await addAdmin(ws);
    const token = await issue(ws, admin, ["read", "draft", "write", "send"]);
    const reasons = async () => {
      const a = await run(ws, token, "merge");
      return `${a.decision}:${a.reason}`;
    };

    expect(await reasons()).toBe("propose:level_suggest");

    await owner("update workspace_members set role = 'viewer' where workspace_id = $1 and user_id = $2", [ws, admin]);
    expect(await run(ws, token, "merge")).toMatchObject({ decision: "refuse", reason: "role" });
    // a viewer's token still reads
    expect(await run(ws, token, "read")).toMatchObject({ decision: "run" });

    await owner("delete from workspace_members where workspace_id = $1 and user_id = $2", [ws, admin]);
    expect(await run(ws, token, "merge")).toMatchObject({ decision: "refuse", reason: "not_a_member" });

    await owner("update agent_tokens set revoked_at = now() where id = $1", [token]);
    expect(await run(ws, token, "merge")).toMatchObject({ decision: "refuse", reason: "token_invalid" });

    const second = await addAdmin(ws);
    // created 2 days ago and expired 1 day ago: expires_at (now - 1 day) is after created_at (now - 2 days)
    const expired = await issue(ws, second, ["read", "draft", "write", "send"], { created: "2 days", expires: "-1 day" });
    expect(await run(ws, expired, "merge")).toMatchObject({ decision: "refuse", reason: "token_invalid" });

    expect(await run(ws, randomUUID(), "merge")).toMatchObject({ decision: "refuse", reason: "token_invalid" });
  });
});
