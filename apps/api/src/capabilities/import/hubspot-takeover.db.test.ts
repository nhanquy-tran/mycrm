import { decryptSecret } from "@mycrm/shared/secrets";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { loadSessionConfig, withWorkspace } from "../workspaces";
import { clearOwnerMissing, runHubspotSyncTick } from "./index";
import { connect, holdSweepLockPerTest, hsId, item, KEY, newStub, stateOf, syncDeps, T0 } from "./hubspot.kit.test";
import { enabled, sqlState, useImportDb } from "./import.kit.test";

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });
const SYSTEM = { kind: "system", id: null } as const;

const tokenInfo = (async () =>
  new Response(JSON.stringify({ hubId: 123, scopes: ["crm.objects.contacts.read"] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  })) as typeof fetch;

describe.skipIf(!enabled)("hubspot reconnect takeover (database)", () => {
  const kit = useImportDb();
  holdSweepLockPerTest(kit);

  const app = (clearSyncPause: (client: pg.PoolClient, workspaceId: string) => Promise<void> = clearOwnerMissing) =>
    createApp({
      dbReady: async () => true,
      workspaces: { pool: kit.pool(), session },
      connections: {
        pool: kit.pool(),
        session,
        encryptionKey: KEY,
        google: { config: null, fetch: tokenInfo },
        hubspot: { fetch: tokenInfo, clearSyncPause },
      },
    });

  const reconnect = (cookie: string, token: string, clear?: (client: pg.PoolClient, workspaceId: string) => Promise<void>) =>
    app(clear).request("/connections/hubspot", {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ token }),
    });

  const seedState = (ws: string, type: string, lastError: string | null) =>
    kit.seed("insert into hubspot_sync_state (workspace_id, object_type, last_error, updated_at) values ($1, $2, $3, now() - interval '1 day')", [ws, type, lastError]);

  const stateRows = async (ws: string) =>
    (await kit.pool().query<{ object_type: string; last_error: string | null; updated_at: Date }>(
      "select object_type, last_error, updated_at from hubspot_sync_state where workspace_id = $1 order by object_type",
      [ws],
    )).rows;

  const connection = async (ws: string) =>
    (await kit.pool().query<{ connected_by: string | null; connected_at: Date; token_ciphertext: string }>(
      "select connected_by, connected_at, token_ciphertext from hubspot_connections where workspace_id = $1",
      [ws],
    )).rows[0];

  const asApp = async (ws: string, sql: string, params: unknown[] = []) => {
    try {
      const r = await withWorkspace(kit.pool(), ws, (c) => c.query(sql, params), SYSTEM);
      return { count: r.rowCount ?? 0, code: undefined as string | undefined };
    } catch (e) {
      return { count: 0, code: sqlState(e) };
    }
  };

  it("IMP-90 grants after the migration", async () => {
    const a = await kit.newWorkspace();
    const other = await kit.newWorkspace();
    await connect(kit, a.ws, a.admin.user, "tok-90");
    const before = await connection(a.ws);

    const by = await asApp(a.ws, "update hubspot_connections set connected_by = $1 where workspace_id = $2", [a.member.user, a.ws]);
    expect(by).toEqual({ count: 1, code: undefined });
    const at = await asApp(a.ws, "update hubspot_connections set connected_at = now() + interval '1 hour' where workspace_id = $1", [a.ws]);
    expect(at).toEqual({ count: 1, code: undefined });
    const moved = await connection(a.ws);
    expect(moved?.connected_by).toBe(a.member.user);
    expect(moved?.connected_at.getTime()).toBeGreaterThan(before?.connected_at.getTime() ?? Infinity);

    const ws = await asApp(a.ws, "update hubspot_connections set workspace_id = $1 where workspace_id = $2", [other.ws, a.ws]);
    expect(ws.code).toBe("42501");
  });

  it("IMP-91 only owner_missing in this workspace is cleared", async () => {
    const a = await kit.newWorkspace();
    const b = await kit.newWorkspace();
    await connect(kit, a.ws, null, "tok-91-old");
    await seedState(a.ws, "contacts", "owner_missing");
    await seedState(a.ws, "companies", "owner_missing");
    await seedState(a.ws, "deals", "hubspot_unavailable");
    await seedState(b.ws, "contacts", "owner_missing");
    const bBefore = await stateRows(b.ws);
    const aBefore = await stateRows(a.ws);

    const res = await reconnect(a.admin.cookie, "tok-91-new");
    expect(res.status).toBe(200);

    const after = await stateRows(a.ws);
    expect(after.map((r) => [r.object_type, r.last_error])).toEqual([
      ["companies", null],
      ["contacts", null],
      ["deals", "hubspot_unavailable"],
    ]);
    // the unrelated row keeps its value and its time; so does the other workspace
    expect(after.find((r) => r.object_type === "deals")?.updated_at.getTime()).toBe(aBefore.find((r) => r.object_type === "deals")?.updated_at.getTime());
    expect(await stateRows(b.ws)).toEqual(bBefore);

    // the connection was taken over by the reconnecting admin with the new token
    const conn = await connection(a.ws);
    expect(conn?.connected_by).toBe(a.admin.user);
    expect(decryptSecret(KEY, conn?.token_ciphertext ?? "", `hubspot-token:${a.ws}`)).toBe("tok-91-new");

    expect((await reconnect(a.admin.cookie, "tok-91-newer")).status).toBe(200);
    expect((await stateRows(a.ws)).map((r) => r.last_error)).toEqual([null, null, "hubspot_unavailable"]);
  });

  it("IMP-94 setting and clearing both move updated_at", async () => {
    const { ws } = await kit.newWorkspace();
    await seedState(ws, "contacts", null);
    const written = async (sql: string) => {
      expect(await asApp(ws, sql, [ws])).toEqual({ count: 1, code: undefined });
      return (await stateRows(ws))[0]?.updated_at.getTime() ?? 0;
    };
    const old = (await stateRows(ws))[0]?.updated_at.getTime() ?? 0;

    const set = await written("update hubspot_sync_state set last_error = 'db_failed' where workspace_id = $1");
    expect(set).toBeGreaterThan(old);
    // same value, other column: updated_at stays as it was
    const same = await written("update hubspot_sync_state set last_error = 'db_failed', skipped = 3 where workspace_id = $1");
    expect(same).toBe(set);
    const cleared = await written("update hubspot_sync_state set last_error = null where workspace_id = $1");
    expect(cleared).toBeGreaterThan(set);
  });

  it("IMP-93 a failed clear rolls the stored reconnect back in the database", async () => {
    const a = await kit.newWorkspace();
    await connect(kit, a.ws, a.member.user, "tok-one");
    await seedState(a.ws, "contacts", "owner_missing");
    const before = await connection(a.ws);

    const res = await reconnect(a.admin.cookie, "tok-two", async () => {
      throw new Error("clear failed");
    });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe("unavailable");

    const kept = await connection(a.ws);
    expect(kept?.connected_by).toBe(a.member.user);
    expect(kept?.token_ciphertext).toBe(before?.token_ciphertext);
    expect(decryptSecret(KEY, kept?.token_ciphertext ?? "", `hubspot-token:${a.ws}`)).toBe("tok-one");
    expect((await stateRows(a.ws))[0]?.last_error).toBe("owner_missing");
  });

  it("IMP-95 paused workspace resumes", async () => {
    const { ws, admin } = await kit.newWorkspace();
    const gone = await kit.addUser(ws, "admin");
    await connect(kit, ws, gone.user, "tok-95-old");
    await kit.seed("delete from workspace_members where user_id = $1", [gone.user]);
    await kit.seed("delete from users where id = $1", [gone.user]);
    expect((await connection(ws))?.connected_by).toBeNull();

    const stub = newStub();
    stub.items.contacts.push(item(hsId(1), T0, { firstname: "Resumed", email: "resumed@hs.test" }));
    const { deps } = syncDeps(kit.pool(), { "tok-95-old": stub, "tok-95-new": stub });

    await runHubspotSyncTick(deps);
    expect((await stateOf(kit, ws, "contacts"))?.last_error).toBe("owner_missing");
    expect(await kit.count("select 1 from contacts where workspace_id = $1", [ws])).toBe(0);

    expect((await reconnect(admin.cookie, "tok-95-new")).status).toBe(200);
    await runHubspotSyncTick(deps);

    expect(await kit.count("select 1 from contacts where workspace_id = $1 and email = 'resumed@hs.test'", [ws])).toBe(1);
    expect((await stateOf(kit, ws, "contacts"))?.last_error ?? null).toBeNull();
    const actor = await kit.pool().query<{ actor_id: string | null }>(
      "select a.actor_id from audit_events a join contacts c on c.id::text = a.row_id where a.workspace_id = $1 and a.table_name = 'contacts' and a.operation = 'insert' and c.email = 'resumed@hs.test'",
      [ws],
    );
    expect(actor.rows.map((r) => r.actor_id)).toEqual([admin.user]);
  }, 60_000);
});
