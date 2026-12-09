import { randomUUID } from "node:crypto";
import type pg from "pg";
import { createApp } from "../../app";
import { loadSessionConfig, signValue } from "../workspaces";
import { hashAgentToken } from "./authenticate";
import type { RateLimiter } from "./index";

export const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });
export const sessionCookie = `mycrm_session=${signValue("a-session-token", session.secret)}`;

export type FakeToken = {
  id: string;
  secret: string;
  workspaceId: string;
  scopes: string[];
  role: string;
  revoked: boolean;
};

export type FakeState = {
  tokens: FakeToken[];
  levels: Record<string, string>;
  lookupFails: boolean;
  admitFails: boolean;
  sql: string[];
};

export const newState = (): FakeState => ({ tokens: [], levels: {}, lookupFails: false, admitFails: false, sql: [] });

export function addToken(state: FakeState, over: Partial<FakeToken> = {}): FakeToken {
  const token: FakeToken = {
    id: randomUUID(),
    secret: `mcrm_at_${randomUUID().replaceAll("-", "")}`,
    workspaceId: randomUUID(),
    scopes: ["read"],
    role: "member",
    revoked: false,
    ...over,
  };
  state.tokens.push(token);
  return token;
}

const CONTACT_ROW = {
  id: "00000000-0000-4000-8000-000000000001",
  company_id: null,
  first_name: "Seen",
  last_name: null,
  email: "seen@example.com",
  phone: null,
  title: null,
  created_at: new Date("2026-01-01T00:00:00Z"),
  updated_at: new Date("2026-01-01T00:00:00Z"),
  cursor_at: "2026-01-01 00:00:00+00",
};

// A pool that answers the statements the v1 router can issue; the real `admit` runs on the rows it returns.
export function fakePool(state: FakeState): pg.Pool {
  const answer = (command: string, rows: unknown[] = []) => ({ rows, rowCount: rows.length, command });
  const query = async (text: string, params: unknown[] = []) => {
    state.sql.push(text);
    if (/^\s*(begin|commit|rollback|set local role|select set_config)/i.test(text)) {
      return answer(/^\s*commit/i.test(text) ? "COMMIT" : "SELECT");
    }
    if (/session_lookup/i.test(text)) {
      return answer("SELECT", [{ session_id: randomUUID(), user_id: randomUUID(), workspace_id: randomUUID(), role: "member" }]);
    }
    if (/agent_token_lookup/i.test(text)) {
      if (state.lookupFails) throw new Error("database is down");
      const hit = state.tokens.find((t) => !t.revoked && hashAgentToken(t.secret, session.secret) === params[0]);
      return answer(
        "SELECT",
        hit ? [{ token_id: hit.id, workspace_id: hit.workspaceId, user_id: randomUUID(), scopes: hit.scopes }] : [],
      );
    }
    if (/from \(select 1\) one/i.test(text)) {
      if (state.admitFails) throw new Error("database is down");
      const hit = state.tokens.find((t) => t.id === params[3]);
      const actionClass = String(params[2]);
      return answer("SELECT", [
        {
          tenant: hit?.workspaceId ?? null,
          role: hit?.role ?? null,
          level: state.levels[actionClass] ?? null,
          token_id: hit?.id ?? null,
          token_live: hit ? !hit.revoked : null,
          token_scopes: hit?.scopes ?? null,
          member_since_after_token: hit ? false : null,
        },
      ]);
    }
    if (/\bcontacts\b/i.test(text)) return answer("SELECT", [CONTACT_ROW]);
    return answer("SELECT");
  };
  const client = { query, release: () => undefined };
  return { connect: async () => client, query, on: () => undefined } as unknown as pg.Pool;
}

export const contactStatements = (state: FakeState) => state.sql.filter((text) => /\bcontacts\b/i.test(text));
export const writeStatements = (state: FakeState) => state.sql.filter((text) => /^\s*insert\s+into\s+(public\.)?contacts/i.test(text));

export function v1App(state: FakeState, limiter?: RateLimiter) {
  const pool = fakePool(state);
  const app = createApp({
    dbReady: async () => true,
    workspaces: { pool, session },
    apiV1: { pool, session, ...(limiter ? { limiter } : {}) },
  });
  const send = (method: string, path: string, headers: Record<string, string> = {}, body?: unknown) =>
    app.request(path, {
      method,
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });
  const bearer = (token: FakeToken) => ({ authorization: `Bearer ${token.secret}` });
  return { app, send, bearer };
}
