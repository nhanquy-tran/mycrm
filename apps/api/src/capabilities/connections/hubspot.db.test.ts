import { randomBytes, randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import { decryptSecret, encryptSecret } from "@mycrm/shared/secrets";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";
import { readHubspotToken } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const sessionConfig = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });
const READ = ["crm.objects.contacts.read", "crm.objects.deals.read"];
const aad = (ws: string) => `hubspot-token:${ws}`;

describe.skipIf(!enabled)("hubspot connection (database)", () => {
  let pool: pg.Pool;
  const key = randomBytes(32);
  const workspaces: string[] = [];
  const users: string[] = [];

  const hubspotFetch = (async () =>
    new Response(JSON.stringify({ hubId: 123, scopes: READ }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;

  const app = () =>
    createApp({
      dbReady: async () => true,
      workspaces: { pool, session: sessionConfig },
      connections: {
        pool,
        session: sessionConfig,
        encryptionKey: key,
        google: { config: null, fetch: hubspotFetch },
        hubspot: { fetch: hubspotFetch },
      },
    });

  const newUser = async (ws: string, role: "admin" | "member" = "admin") => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, user, role]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, sessionConfig));
    return { user, cookie: made.cookie.split(";")[0] ?? "" };
  };
  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'HubSpot')", [ws]);
    return { ws, ...(await newUser(ws)) };
  };

  const connect = (a: ReturnType<typeof app>, who: { cookie: string }, token: string) =>
    a.request("/connections/hubspot", {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: who.cookie },
      body: JSON.stringify({ token }),
    });

  const rowsOf = async (ws: string) => (await pool.query("select * from hubspot_connections where workspace_id = $1", [ws])).rows;

  // owner-side statements run as the system so the audit trigger accepts them
  const asOwner = async (sql: string, params: unknown[] = []) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      await c.query(sql, params);
      await c.query("commit");
    } catch (err) {
      await c.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  };
  const seed = (ws: string, ciphertext: string, connectedBy: string | null = null) =>
    asOwner(
      `insert into hubspot_connections (workspace_id, hub_id, scopes, token_ciphertext, connected_by)
       values ($1, '123', $2, $3, $4)`,
      [ws, READ, ciphertext, connectedBy],
    );

  // runs sql as mycrm_app with the given context in its own transaction
  const asApp = async (ctx: { ws?: string }, sql: string, params: unknown[] = []) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role mycrm_app");
      if (ctx.ws) await c.query("select set_config('app.workspace_id', $1, true)", [ctx.ws]);
      await c.query("select set_config('app.actor_kind', 'system', true)");
      const r = await c.query(sql, params);
      await c.query("rollback");
      return { rows: r.rows, count: r.rowCount ?? 0, code: undefined as string | undefined };
    } catch (e) {
      await c.query("rollback").catch(() => undefined);
      return { rows: [], count: 0, code: (e as { code?: string }).code };
    } finally {
      c.release();
    }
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

  it("IMP-58 only ciphertext is stored and nothing echoes the token", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    try {
      const { ws, cookie } = await newWorkspace();
      const token = `pat-na1-${randomUUID()}`;
      const a = app();
      const putRes = await connect(a, { cookie }, token);
      expect(putRes.status).toBe(200);
      const putText = await putRes.text();
      const getText = await (await a.request("/connections/hubspot", { headers: { cookie } })).text();

      const rows = await rowsOf(ws);
      expect(rows).toHaveLength(1);
      const stored = String(rows[0].token_ciphertext);
      expect(stored).toMatch(/^v1\./);
      expect(decryptSecret(key, stored, aad(ws))).toBe(token);
      expect(() => decryptSecret(key, stored, aad(randomUUID()))).toThrow();

      const others = JSON.stringify({ ...rows[0], token_ciphertext: "" });
      const audit = (await pool.query("select row_to_json(a)::text as t from audit_events a where workspace_id = $1", [ws])).rows
        .map((r: { t: string }) => r.t)
        .join("\n");
      const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
      for (const text of [stored, putText, getText, others, audit, logged]) expect(text).not.toContain(token);
      expect(putText).not.toContain(stored);
      expect(getText).not.toContain(stored);
      expect(audit).not.toContain(stored);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });

  it("IMP-63 reconnect and a concurrent double connect", async () => {
    const { ws, cookie } = await newWorkspace();
    const a = app();
    expect((await connect(a, { cookie }, "pat-na1-A")).status).toBe(200);
    await asOwner("update hubspot_connections set status = 'error', hub_id = '999' where workspace_id = $1", [ws]);

    expect((await connect(a, { cookie }, "pat-na1-B")).status).toBe(200);
    let rows = await rowsOf(ws);
    expect(rows).toHaveLength(1);
    expect(decryptSecret(key, String(rows[0].token_ciphertext), aad(ws))).toBe("pat-na1-B");
    expect(rows[0].status).toBe("active");
    expect(rows[0].hub_id).toBe("123");
    expect(rows[0].scopes).toEqual(READ);

    const both = await Promise.all([connect(a, { cookie }, "pat-na1-C"), connect(a, { cookie }, "pat-na1-D")]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    rows = await rowsOf(ws);
    expect(rows).toHaveLength(1);
    expect(["pat-na1-C", "pat-na1-D"]).toContain(decryptSecret(key, String(rows[0].token_ciphertext), aad(ws)));
  });

  it("IMP-64 disconnect deletes and readHubspotToken fails closed", async () => {
    const { ws, cookie } = await newWorkspace();
    const a = app();
    const deps = { pool, encryptionKey: key };
    await connect(a, { cookie }, "pat-na1-live");
    expect(await readHubspotToken(deps, ws)).toBe("pat-na1-live");

    const noConfirm = await a.request("/connections/hubspot", { method: "DELETE", headers: { cookie } });
    expect(noConfirm.status).toBe(400);
    expect(((await noConfirm.json()) as { error: string }).error).toBe("confirmation_required");
    expect(await rowsOf(ws)).toHaveLength(1);

    const ok = await a.request("/connections/hubspot?confirm=true", { method: "DELETE", headers: { cookie } });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { revokedAtProvider: boolean }).revokedAtProvider).toBe(false);
    expect(await rowsOf(ws)).toHaveLength(0);

    const again = await a.request("/connections/hubspot?confirm=true", { method: "DELETE", headers: { cookie } });
    expect(again.status).toBe(404);
    expect(((await again.json()) as { error: string }).error).toBe("not_connected");
    await expect(readHubspotToken(deps, ws)).rejects.toThrow();

    await seed(ws, encryptSecret(randomBytes(32), "pat-na1-foreign", aad(ws)));
    await expect(readHubspotToken(deps, ws)).rejects.toThrow();
    expect((await rowsOf(ws))[0].status).toBe("error");
  });

  it("IMP-65 isolation between workspaces", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    await seed(a.ws, "v1.a.b.c", a.user);

    for (const ctx of [{ ws: b.ws }, {}]) {
      expect((await asApp(ctx, "select * from hubspot_connections where workspace_id = $1", [a.ws])).rows).toHaveLength(0);
      expect((await asApp(ctx, "select * from hubspot_connections")).rows.filter((r) => r.workspace_id === a.ws)).toHaveLength(0);
      expect((await asApp(ctx, "update hubspot_connections set status = 'error' where workspace_id = $1", [a.ws])).count).toBe(0);
      expect((await asApp(ctx, "delete from hubspot_connections where workspace_id = $1", [a.ws])).count).toBe(0);
    }
    const crossInsert = await asApp(
      { ws: b.ws },
      "insert into hubspot_connections (workspace_id, hub_id, scopes, token_ciphertext) values ($1, '1', array['x.read'], 'v1.a.b.c')",
      [a.ws],
    );
    expect(crossInsert.code).toBe("42501");
    expect((await asApp({ ws: a.ws }, "update hubspot_connections set workspace_id = $1", [b.ws])).code).toBe("42501");
    expect((await asApp({ ws: a.ws }, "update hubspot_connections set connected_by = null")).code).toBe("42501");
    expect((await asApp({ ws: a.ws }, "select hub_id from hubspot_connections")).rows).toHaveLength(1);

    await pool.query("delete from workspace_members where user_id = $1", [a.user]);
    await asOwner("delete from users where id = $1", [a.user]);
    const kept = await rowsOf(a.ws);
    expect(kept).toHaveLength(1);
    expect(kept[0].connected_by).toBeNull();

    await pool.query("delete from workspaces where id = $1", [a.ws]);
    expect(await rowsOf(a.ws)).toHaveLength(0);
  });
});
