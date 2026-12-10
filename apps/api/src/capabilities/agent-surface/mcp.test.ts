import { randomUUID } from "node:crypto";
import type pg from "pg";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AiRouter } from "@mycrm/ai";
import { createApp } from "../../app";
import { answerQuestion } from "../ask";
import { addToken, fakePool, newState, session, sessionCookie, type FakeState, type FakeToken } from "./v1.kit.test";

vi.mock("../ask", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  answerQuestion: vi.fn(),
}));

const answer = vi.mocked(answerQuestion);
const ORIGIN = "http://localhost:8090";

type Rpc = { jsonrpc?: string; id?: unknown; result?: Record<string, unknown>; error?: { code: number; message: string } };
type ToolResult = { isError?: boolean; content: { type: string; text: string }[] };

function mcpApp(state: FakeState, pool: pg.Pool = fakePool(state)) {
  process.env.PUBLIC_URL = ORIGIN;
  const ai = { run: vi.fn() } as unknown as AiRouter;
  const app = createApp({
    dbReady: async () => true,
    workspaces: { pool, session },
    mcp: { pool, session, ai },
  });
  const raw = (method: string, headers: Record<string, string>, body?: string) =>
    app.request("/mcp", { method, headers: { "content-type": "application/json", ...headers }, ...(body === undefined ? {} : { body }) });
  const rpc = (headers: Record<string, string>, message: unknown) => raw("POST", headers, JSON.stringify(message));
  const bearer = (token: FakeToken) => ({ authorization: `Bearer ${token.secret}` });
  const call = async (token: FakeToken, name: string, args: Record<string, unknown>) => {
    const res = await rpc(bearer(token), { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
    const body = (await res.json()) as Rpc;
    return { status: res.status, body, tool: body.result as unknown as ToolResult | undefined };
  };
  return { app, raw, rpc, bearer, call };
}

const SAFE = /^\s*(begin|commit|rollback|set local role|select set_config)|agent_token_lookup|from \(select 1\) one/i;
const sideEffects = (state: FakeState) => state.sql.filter((text) => !SAFE.test(text));
const text = (r: ToolResult | undefined) => r?.content.map((c) => c.text).join("\n") ?? "";
const UUID = randomUUID();

describe("MCP server (unit)", () => {
  beforeEach(() => {
    answer.mockReset();
  });

  it("AGT-10 only a live bearer reaches a tool", async () => {
    const state = newState();
    const live = addToken(state);
    const revoked = addToken(state, { revoked: true });
    const { rpc, bearer } = mcpApp(state);
    const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };

    expect((await rpc(bearer(live), list)).status).toBe(200);

    for (const headers of [bearer(revoked), { cookie: sessionCookie }, { authorization: "Basic abc" }, { authorization: "Bearer nope" }]) {
      const res = await rpc(headers, list);
      expect(res.status, JSON.stringify(headers)).toBe(401);
      expect(res.headers.get("www-authenticate")).toBe("Bearer");
    }

    const lookups = () => state.sql.filter((s) => /agent_token_lookup/i.test(s)).length;
    const before = lookups();
    const foreign = await rpc({ ...bearer(live), origin: "https://evil.example" }, list);
    expect(foreign.status).toBe(403);
    expect(lookups()).toBe(before);

    state.lookupFails = true;
    const down = await rpc(bearer(live), list);
    expect(down.status).toBe(503);
    expect(sideEffects(state)).toEqual([]);
  });

  it("AGT-11 the envelope follows MCP", async () => {
    const state = newState();
    const token = addToken(state);
    const { rpc, raw, bearer } = mcpApp(state);
    const h = bearer(token);

    const init = (await (await rpc(h, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } })).json()) as Rpc;
    expect(init.result?.protocolVersion).toBe("2025-03-26");
    expect(init.result?.capabilities).toHaveProperty("tools");
    const other = (await (await rpc(h, { jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } })).json()) as Rpc;
    expect(other.result?.protocolVersion).toBe("2025-06-18");

    const ping = (await (await rpc(h, { jsonrpc: "2.0", id: 3, method: "ping" })).json()) as Rpc;
    expect(ping.result).toEqual({});

    const listed = (await (await rpc(h, { jsonrpc: "2.0", id: 4, method: "tools/list" })).json()) as Rpc;
    const tools = listed.result?.tools as { name: string; inputSchema: unknown }[];
    expect(tools.map((t) => t.name).sort()).toEqual(
      ["ask", "decide_proposal", "get_record", "list_proposals", "propose_change", "search_records"],
    );
    expect(tools.every((t) => typeof t.inputSchema === "object" && t.inputSchema !== null)).toBe(true);

    const note = await rpc(h, { jsonrpc: "2.0", method: "notifications/initialized" });
    expect(note.status).toBe(202);

    const unknown = (await (await rpc(h, { jsonrpc: "2.0", id: 5, method: "nope" })).json()) as Rpc;
    expect(unknown.error?.code).toBe(-32601);

    const batch = await rpc(h, [{ jsonrpc: "2.0", id: 1, method: "ping" }]);
    expect(batch.status).toBe(400);
    expect(((await batch.json()) as Rpc).error?.code).toBe(-32600);

    const junk = await raw("POST", h, "this is not json");
    expect(junk.status).toBe(400);
    expect(((await junk.json()) as Rpc).error?.code).toBe(-32700);

    const get = await raw("GET", h);
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toBe("POST");
  });

  it("AGT-14 ask returns citations and fails closed", async () => {
    const state = newState();
    const token = addToken(state, { scopes: ["read"] });
    const { call } = mcpApp(state);

    answer.mockResolvedValueOnce({ status: "answered", answer: "Acme is a customer", citations: [{ kind: "company", id: UUID, title: "Acme Ltd" }] });
    const ok = await call(token, "ask", { question: "who is acme" });
    expect(ok.tool?.isError).toBeFalsy();
    expect(text(ok.tool)).toContain("Acme is a customer");
    expect(text(ok.tool)).toContain(UUID);
    expect(answer).toHaveBeenCalledTimes(1);
    expect(answer.mock.calls[0]?.[1]).toMatchObject({ workspaceId: token.workspaceId, question: "who is acme" });

    answer.mockResolvedValueOnce({ status: "refused", answer: null, citations: [] });
    const refused = await call(token, "ask", { question: "who is acme" });
    expect(refused.tool?.isError).toBeFalsy();
    expect(text(refused.tool)).toContain("refused");

    answer.mockRejectedValueOnce(new Error("router is down with secret detail"));
    const failed = await call(token, "ask", { question: "who is acme" });
    expect(failed.tool?.isError).toBe(true);
    expect(text(failed.tool).toLowerCase()).toContain("temporarily unavailable");
    expect(text(failed.tool)).not.toContain("secret detail");

    const long = await call(token, "ask", { question: "q".repeat(501) });
    expect(long.body.error?.code).toBe(-32602);
    const empty = await call(token, "ask", { question: "   " });
    expect(empty.body.error?.code).toBe(-32602);
    expect(answer).toHaveBeenCalledTimes(3);
  });

  it("AGT-18 refused admission runs nothing", async () => {
    const notAllowed = (r: ToolResult | undefined) => {
      expect(r?.isError).toBe(true);
      expect(text(r).toLowerCase()).toContain("not allowed");
    };
    const proposal = { action_class: "record_create", summary: "Add Ada", source_type: "note", source_id: UUID, payload: { kind: "contact" } };

    // a token without read: every read tool is refused
    const state = newState();
    const noRead = addToken(state, { scopes: ["draft"] });
    const { call } = mcpApp(state);
    state.sql.length = 0;
    for (const [name, args] of [
      ["search_records", { query: "acme" }],
      ["get_record", { type: "contact", id: UUID }],
      ["ask", { question: "who is acme" }],
      ["list_proposals", {}],
    ] as const) {
      notAllowed((await call(noRead, name, { ...args })).tool);
    }
    expect(answer).not.toHaveBeenCalled();
    expect(sideEffects(state)).toEqual([]);

    // a viewer asked to propose
    state.levels.record_create = "do_and_tell";
    const viewer = addToken(state, { scopes: ["read", "write"], role: "viewer" });
    notAllowed((await call(viewer, "propose_change", proposal)).tool);

    // a draft token rejecting while internal_write is off
    state.levels.internal_write = "off";
    const draft = addToken(state, { scopes: ["read", "draft"] });
    notAllowed((await call(draft, "decide_proposal", { id: UUID, decision: "reject" })).tool);
    expect(sideEffects(state)).toEqual([]);

    // a token revoked after its authentication
    const gone = addToken(state, { scopes: ["read"] });
    const base = fakePool(state);
    const revokingPool = {
      ...base,
      connect: async () => {
        const client = await base.connect();
        return {
          query: async (sql: string, params?: unknown[]) => {
            const res = await client.query(sql, params);
            if (/agent_token_lookup/i.test(sql)) gone.revoked = true;
            return res;
          },
          release: () => undefined,
        };
      },
    } as unknown as pg.Pool;
    notAllowed((await mcpApp(state, revokingPool).call(gone, "search_records", { query: "acme" })).tool);
    expect(sideEffects(state)).toEqual([]);

    // a failing admission store
    const ok = addToken(state, { scopes: ["read", "draft", "write"] });
    state.admitFails = true;
    for (const [name, args] of [
      ["search_records", { query: "acme" }],
      ["decide_proposal", { id: UUID, decision: "reject" }],
      ["propose_change", proposal],
    ] as const) {
      const res = await call(ok, name, { ...args });
      expect(res.tool?.isError).toBe(true);
      expect(text(res.tool).toLowerCase()).toContain("temporarily unavailable");
    }
    expect(sideEffects(state)).toEqual([]);
    expect(answer).not.toHaveBeenCalled();
  });
});
