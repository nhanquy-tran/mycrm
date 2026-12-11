import { randomBytes } from "node:crypto";
import { databaseEnabled, useDatabase } from "@mycrm/db/testing";
import type { AiProviderSettingView } from "@mycrm/shared";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });
const models = { small: "m-small", mid: "m-mid", large: "m-large" };
const lookup = (_h: string, _o: unknown, cb: (e: null, a: { address: string; family: number }[]) => void) =>
  cb(null, [{ address: "93.184.216.34", family: 4 }]);

describe.skipIf(!databaseEnabled)("ai provider settings routes (database)", () => {
  const { pool, newWorkspace: createWorkspace, addMember } = useDatabase({ workspaceName: "AI settings routes" });
  const key = randomBytes(32);

  const inWorkspace = (id: string, fn: (c: pg.PoolClient) => Promise<unknown>, actor?: { kind: "person" | "agent" | "system"; id: string | null }) =>
    withWorkspace(pool, id, fn, actor) as Promise<never>;

  const appFor = () =>
    createApp({
      dbReady: async () => true,
      workspaces: { pool, session },
      aiSettings: { inWorkspace, encryptionKey: key, env: {}, lookup },
    });

  const addUser = async (ws: string, role: "admin" | "member") => {
    const user = await addMember(ws, role);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return { user, cookie: made.cookie.split(";")[0] ?? "" };
  };

  const newWorkspace = async () => {
    const ws = await createWorkspace();
    return { ws, admin: await addUser(ws, "admin"), member: await addUser(ws, "member") };
  };

  const send = (method: string, cookie: string, body?: unknown, app = appFor()) =>
    app.request("/settings/ai-provider", {
      method,
      headers: { cookie, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  const rows = async (ws: string) =>
    (await pool.query("select * from ai_provider_settings where workspace_id = $1", [ws])).rows as Record<string, unknown>[];

  it("AIR-23 PUT then GET never returns the key or its ciphertext", async () => {
    const { ws, admin } = await newWorkspace();
    const put = await send("PUT", admin.cookie, { kind: "openai-compatible", baseUrl: "https://llm.example-b.com/v1", models, apiKey: "sk-live-abc" });
    expect(put.status).toBe(200);
    expect(await put.text()).not.toContain("sk-live-abc");

    const got = await send("GET", admin.cookie);
    expect(got.status).toBe(200);
    const text = await got.text();
    const body = JSON.parse(text) as Extract<AiProviderSettingView, { keySet: boolean }>;
    expect(body).toMatchObject({ kind: "openai-compatible", keySet: true });
    expect(text).not.toContain("sk-live-abc");
    const ciphertext = String((await rows(ws))[0]?.["api_key_ciphertext"] ?? "");
    expect(ciphertext).not.toBe("");
    expect(text).not.toContain(ciphertext);
    expect(text).not.toMatch(/ciphertext|apiKey/i);
  });

  it("AIR-26 a member cannot change the provider and an admin can remove it", async () => {
    const { ws, admin, member } = await newWorkspace();
    await send("PUT", admin.cookie, { kind: "openai-compatible", baseUrl: "https://llm.example-b.com/v1", models, apiKey: "sk-live-abc" });
    const before = await rows(ws);
    expect(before).toHaveLength(1);

    expect((await send("PUT", member.cookie, { kind: "ollama", models })).status).toBe(403);
    expect((await send("DELETE", member.cookie)).status).toBe(403);
    expect(await rows(ws)).toEqual(before);

    expect((await send("DELETE", admin.cookie)).status).toBe(204);
    expect(await rows(ws)).toHaveLength(0);
    expect(await (await send("GET", admin.cookie)).json()).toEqual({ kind: "platform" });
  });

  it("AIR-26 the routes answer through createApp with the aiSettings deps", async () => {
    const { admin } = await newWorkspace();
    const res = await send("GET", admin.cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ kind: "platform" });

    const without = createApp({ dbReady: async () => true, workspaces: { pool, session } });
    expect((await send("GET", admin.cookie, undefined, without)).status).toBe(404);
  });

  it("AIR-26 an admin's PUT is audited with the admin as actor", async () => {
    const { ws, admin } = await newWorkspace();
    const res = await send("PUT", admin.cookie, { kind: "openai-compatible", baseUrl: "https://llm.example-b.com/v1", models, apiKey: "sk-live-abc" });
    expect(res.status).toBe(200);
    const events = (
      await pool.query(
        "select * from audit_events where workspace_id = $1 and table_name = 'ai_provider_settings' order by id",
        [ws],
      )
    ).rows as Record<string, unknown>[];
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ operation: "insert", actor_kind: "person", actor_id: admin.user });
    expect(JSON.stringify(events[0])).not.toContain("sk-live-abc");
  });

  it("AIR-28 http, loopback and metadata addresses are refused on save", async () => {
    const { ws, admin } = await newWorkspace();
    for (const baseUrl of ["http://api.example-llm.com/v1", "https://127.0.0.1/v1", "https://169.254.169.254/v1"]) {
      const res = await send("PUT", admin.cookie, { kind: "openai-compatible", baseUrl, models, apiKey: "sk-live-abc" });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: "endpoint_not_allowed" });
    }
    expect(await rows(ws)).toHaveLength(0);
  });
});
