import { randomUUID } from "node:crypto";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { loadSessionConfig, signValue } from "../workspaces";

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });
const cookie = `mycrm_session=${signValue("a-session-token", session.secret)}`;

function fakeDb(state: { role: string; failing: boolean }) {
  const sql: string[] = [];
  const answer = (command: string, rows: unknown[] = []) => ({ rows, rowCount: rows.length, command });
  const client = {
    query: async (text: string) => {
      sql.push(text);
      if (/session_lookup/i.test(text)) {
        return answer("SELECT", [
          { session_id: randomUUID(), user_id: randomUUID(), workspace_id: randomUUID(), role: state.role },
        ]);
      }
      if (/^\s*(begin|commit|rollback|set local role|select set_config)/i.test(text)) {
        return answer(/^\s*commit/i.test(text) ? "COMMIT" : "SELECT");
      }
      if (state.failing) throw new Error("database is down");
      return answer("SELECT");
    },
    release: () => undefined,
  };
  const pool = { connect: async () => client, query: client.query, on: () => undefined } as unknown as pg.Pool;
  return { pool, sql };
}

describe("agent token create route", () => {
  it("AGT-02 bad requests write nothing", async () => {
    const state = { role: "member", failing: false };
    const { pool, sql } = fakeDb(state);
    const app = createApp({
      dbReady: async () => true,
      workspaces: { pool, session },
      agentTokens: { pool, session },
    });
    const post = (body: unknown, withCookie = true) =>
      app.request("/settings/agent-tokens", {
        method: "POST",
        headers: { "content-type": "application/json", ...(withCookie ? { cookie } : {}) },
        body: typeof body === "string" ? body : JSON.stringify(body),
      });
    const valid = { name: "claude", scopes: ["read"], expiresInDays: 30 };

    const bad: unknown[] = [
      {},
      "{not json",
      { ...valid, scopes: [] },
      { ...valid, scopes: ["root"] },
      { ...valid, expiresInDays: 0 },
      { ...valid, expiresInDays: 366 },
      { ...valid, name: "   " },
      { ...valid, name: "x".repeat(81) },
    ];
    for (const body of bad) {
      const res = await post(body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_request" });
    }

    expect((await post(valid, false)).status).toBe(401);

    state.role = "viewer";
    expect((await post(valid)).status).toBe(403);

    // an insert attempted while the database is failing writes nothing, so only the earlier statements are checked
    const beforeFailure = sql.slice();
    state.role = "member";
    state.failing = true;
    const down = await post(valid);
    expect(down.status).toBe(503);
    expect(await down.json()).toEqual({ error: "unavailable" });

    expect(beforeFailure.filter((text) => /insert\s+into\s+(public\.)?agent_tokens/i.test(text))).toEqual([]);
  });
});
