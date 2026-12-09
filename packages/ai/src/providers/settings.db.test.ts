import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { decryptSecret } from "@mycrm/shared/secrets";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAiRouter, testing } from "../router/index.ts";
import type { InWorkspace } from "../cost/index.ts";
import type { GuardedLookup } from "./endpoint.ts";
import { createAnthropicProvider } from "./anthropic.ts";
import { createWorkspaceResolver, readAiProviderSetting, saveAiProviderSetting } from "./settings.ts";
import { fixture, stubFetch, testPrices } from "./test-support.ts";
import { classifyThread } from "./test-tasks.ts";

const { allowAll, memoryRecorder } = testing;

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const publicLookup: GuardedLookup = (_h, _o, cb) => cb(null, [{ address: "93.184.216.34", family: 4 }]);
const privateLookup: GuardedLookup = (_h, _o, cb) => cb(null, [{ address: "10.0.0.5", family: 4 }]);

const compatBody = {
  id: "c1",
  object: "chat.completion",
  model: "m-small",
  choices: [{ index: 0, message: { role: "assistant", content: '{"label":"deal","confidence":0.8}' }, finish_reason: "stop" }],
  usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
};

const models = { small: "m-small", mid: "m-mid", large: "m-large" };
const BASE = "https://llm.example-b.com/v1";

describe.skipIf(!enabled)("workspace AI provider settings (database, as mycrm_app)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const userIds: string[] = [];
  const key = randomBytes(32);
  const env = {};

  // same transaction shape as withWorkspace in apps/api (a package must not import an app)
  const inWorkspace: InWorkspace = async (workspaceId, fn, actor) => {
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("set local role mycrm_app");
      await client.query("select set_config('app.workspace_id', $1, true)", [workspaceId]);
      if (actor) {
        await client.query("select set_config('app.actor_kind', $1, true), set_config('app.actor_id', $2, true)", [
          actor.kind,
          actor.id ?? "",
        ]);
      }
      const result = await fn(client);
      await client.query("commit");
      return result;
    } catch (err) {
      await client.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  };

  // as mycrm_app with the given workspace (or none); always rolled back
  const asApp = async (ws: string | null, sql: string, params: unknown[] = []) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role mycrm_app");
      if (ws) await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
      await c.query("select set_config('app.actor_kind', 'system', true)");
      const r = await c.query(sql, params);
      return { count: r.rowCount ?? 0, rows: r.rows as Record<string, unknown>[], code: undefined as string | undefined };
    } catch (e) {
      return { count: 0, rows: [], code: (e as { code?: string }).code };
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  };

  const newWorkspace = async (): Promise<string> => {
    const id = randomUUID();
    workspaces.push(id);
    await pool.query("insert into workspaces (id, name) values ($1, 'Provider settings')", [id]);
    return id;
  };

  const newUser = async (ws: string): Promise<string> => {
    const user = randomUUID();
    userIds.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'admin')", [ws, user]);
    return user;
  };

  const deps = { inWorkspace, encryptionKey: key, env, lookup: publicLookup };

  const saveCompat = async (ws: string, apiKey: string) =>
    saveAiProviderSetting(deps, ws, { kind: "openai-compatible", baseUrl: BASE, models, apiKey }, { kind: "person", id: await newUser(ws) });

  const rowOf = async (ws: string) =>
    (await pool.query("select * from ai_provider_settings where workspace_id = $1", [ws])).rows[0] as
      | { api_key_ciphertext: string }
      | undefined;

  const platform = () => {
    const s = stubFetch(fixture("anthropic-success-cache"));
    return { seen: s.seen, provider: createAnthropicProvider({ apiKey: "platform-key", fetch: s.fn, prices: testPrices }) };
  };

  const runIn = async (ws: string, opts: { key?: Buffer; fetch?: typeof globalThis.fetch; lookup?: GuardedLookup; plat: ReturnType<typeof platform> }) => {
    const resolve = createWorkspaceResolver({
      inWorkspace,
      encryptionKey: opts.key ?? key,
      env,
      platform: opts.plat.provider,
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
      ...(opts.lookup ? { lookup: opts.lookup } : {}),
    });
    const ai = createAiRouter({ resolveProvider: resolve, budgetGate: allowAll, recorders: [memoryRecorder().recorder] });
    return ai.run(classifyThread, { subject: "Quote" }, { workspaceId: ws });
  };

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = new pg.Pool({ connectionString: url });
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.query("delete from users where id = any($1)", [userIds]);
    await pool.end();
  });

  it("AIR-23 the stored key is ciphertext and GET hides it", async () => {
    const a = await newWorkspace();
    const view = await saveCompat(a, "sk-live-abc");
    expect(view).toMatchObject({ kind: "openai-compatible", keySet: true });
    expect(JSON.stringify(view)).not.toContain("sk-live-abc");
    const read = await readAiProviderSetting(deps, a);
    expect(read).toMatchObject({ keySet: true });
    expect(JSON.stringify(read)).not.toContain("sk-live-abc");

    const stored = (await rowOf(a))?.api_key_ciphertext ?? "";
    expect(stored).not.toContain("sk-live-abc");
    expect(JSON.stringify(read)).not.toContain(stored);
    expect(decryptSecret(key, stored, `ai-provider-key:${a}`)).toBe("sk-live-abc");
  });

  it("AIR-23 a ciphertext copied to another workspace does not decrypt", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    await saveCompat(a, "sk-live-abc");
    const stored = (await rowOf(a))?.api_key_ciphertext ?? "";
    expect(stored).not.toBe("");
    expect(() => decryptSecret(key, stored, `ai-provider-key:${b}`)).toThrow();

    // table owner copies A's ciphertext into B's row (as the system, so the audit trigger accepts it)
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      await c.query(
        `insert into ai_provider_settings (workspace_id, kind, base_url, model_small, model_mid, model_large, api_key_ciphertext)
         values ($1, 'openai-compatible', $2, 'm-small', 'm-mid', 'm-large', $3)`,
        [b, BASE, stored],
      );
      await c.query("commit");
    } finally {
      c.release();
    }
    const plat = platform();
    const compat = stubFetch(compatBody);
    const result = await runIn(b, { fetch: compat.fn, plat });
    expect(result).toMatchObject({ ok: false, error: "provider_error" });
    expect(compat.seen).toHaveLength(0);
    expect(plat.seen).toHaveLength(0);
  });

  it("AIR-24 no setting uses the platform provider, a setting uses its own", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    await saveCompat(b, "sk-b-key");
    const plat = platform();
    const compat = stubFetch(compatBody);

    const ra = await runIn(a, { fetch: compat.fn, plat });
    expect(ra).toMatchObject({ ok: true, provider: "anthropic" });
    expect(plat.seen).toHaveLength(1);
    expect(plat.seen[0]?.headers["x-api-key"]).toBe("platform-key");
    expect(compat.seen).toHaveLength(0);

    const rb = await runIn(b, { fetch: compat.fn, plat });
    expect(rb).toMatchObject({ ok: true, provider: "openai-compatible", model: "m-small" });
    expect(plat.seen).toHaveLength(1);
    expect(compat.seen).toHaveLength(1);
    expect(new URL(compat.seen[0]?.url ?? "").host).toBe("llm.example-b.com");
    expect(compat.seen[0]?.headers["authorization"]).toBe("Bearer sk-b-key");
  });

  it("AIR-24 an undecryptable key fails closed", async () => {
    const b = await newWorkspace();
    await saveCompat(b, "sk-b-key");
    const plat = platform();
    const compat = stubFetch(compatBody);
    const result = await runIn(b, { key: randomBytes(32), fetch: compat.fn, plat });
    expect(result).toMatchObject({ ok: false, error: "provider_error" });
    expect(plat.seen).toHaveLength(0);
    expect(compat.seen).toHaveLength(0);
    // GET still works and shows the key as set
    expect(await readAiProviderSetting({ ...deps, encryptionKey: randomBytes(32) }, b)).toMatchObject({ keySet: true });
  });

  it("AIR-27 another workspace and no workspace see nothing", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    await saveCompat(a, "sk-a");
    await saveCompat(b, "sk-b");

    const seen = await asApp(a, "select workspace_id from ai_provider_settings");
    expect(seen.rows.map((r) => r["workspace_id"])).toEqual([a]);

    const upd = await asApp(a, "update ai_provider_settings set model_small = 'hijack' where workspace_id = $1", [b]);
    expect(upd.count).toBe(0);
    expect(upd.code).toBeUndefined();

    const del = await asApp(a, "delete from ai_provider_settings where workspace_id = $1", [b]);
    expect(del.count).toBe(0);

    const ins = await asApp(
      a,
      `insert into ai_provider_settings (workspace_id, kind, base_url, model_small, model_mid, model_large, api_key_ciphertext)
       values ($1, 'openai-compatible', $2, 'x', 'y', 'z', 'v1.a.b.c')`,
      [b, BASE],
    );
    expect(ins.code).toBe("42501");

    const none = await asApp(null, "select * from ai_provider_settings");
    expect(none.count).toBe(0);
  });

  it("AIR-28 a saved host that now resolves privately fails the run", async () => {
    const b = await newWorkspace();
    await saveCompat(b, "sk-b-key"); // saved while the host resolved to a public address
    const plat = platform();
    const result = await runIn(b, { lookup: privateLookup, plat }); // no fetch seam: the guarded fetch runs
    expect(result).toMatchObject({ ok: false, error: "provider_error" });
    expect(plat.seen).toHaveLength(0);
  });
});
