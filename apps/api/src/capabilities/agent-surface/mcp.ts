import { createHmac } from "node:crypto";
import { Hono } from "hono";
import type { Context } from "hono";
import type pg from "pg";
import type { AiRouter } from "@mycrm/ai";
import type { ActionClass, Admission } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { answerQuestion, AskError } from "../ask";
import { hasSource as hasCaptureSource } from "../capture";
import { admit, createProposal, listProposals, parseProposalQuery, rejectProposal } from "../decisions";
import { listFieldEvidence, RECORD_FIELDS } from "../evidence";
import { getRecord, hasSource as hasNoteSource, searchRecords, type RecordType } from "../records";
import { withWorkspace, type SessionConfig } from "../workspaces";
import { authenticateAgentToken } from "./authenticate";
import type { AgentAuthResult } from "./types";

export type McpDeps = { pool: pg.Pool; session: SessionConfig; ai: AiRouter };

type Authed = Extract<AgentAuthResult, { kind: "ok" }>;
type Args = Record<string, unknown>;
type Out = { data: unknown } | { fail: string };
type Prepared =
  | { fail: string }
  | { cls: ActionClass; run: (tx: pg.PoolClient, auth: Authed) => Promise<Out> }
  | { cls: ActionClass; late: (auth: Authed) => Promise<Out> };
type Tool = { description: string; inputSchema: Record<string, unknown>; prepare: (args: Args, deps: McpDeps, auth: Authed) => Prepared };

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

const PROTOCOLS = ["2025-06-18", "2025-03-26"];
const MAX_TEXT = 20_000;
const MAX_PAYLOAD_BYTES = 8 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROPOSAL_CLASSES: readonly ActionClass[] = ["internal_write", "record_create", "merge", "stage_move", "external_send"];
const RECORD_TYPES: Record<RecordType, string> = { contact: "contacts", company: "companies", deal: "deals" };
const NOT_ALLOWED = "not allowed";
const UNAVAILABLE = "temporarily unavailable";

const invalidParams = (message: string): RpcError => new RpcError(-32602, message);
const isObject = (v: unknown): v is Args => typeof v === "object" && v !== null && !Array.isArray(v);

function optionalInt(args: Args, key: string, min: number, max: number, fallback: number): number {
  const v = args[key];
  if (v === undefined) return fallback;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw invalidParams(`${key} must be an integer from ${min} to ${max}`);
  return v;
}

function text(args: Args, key: string, min: number, max: number): string {
  const v = args[key];
  if (typeof v !== "string") throw invalidParams(`${key} is required`);
  const t = v.trim();
  if (t.length < min || t.length > max) throw invalidParams(`${key} must be ${min} to ${max} characters`);
  return t;
}

function oneOf<T extends string>(args: Args, key: string, allowed: readonly T[]): T {
  const v = args[key];
  const found = allowed.find((a) => a === v);
  if (!found) throw invalidParams(`${key} must be one of ${allowed.join(", ")}`);
  return found;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

// only [a-z0-9] survives, so the query cannot inject tsquery syntax; words are OR-ed prefixes
function tsQuery(query: string): string | null {
  const words = [...new Set(query.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 2))].slice(0, 12);
  return words.length > 0 ? words.map((w) => `${w}:*`).join(" | ") : null;
}

// Keeps a result within MAX_TEXT by dropping trailing items of its longest list.
function fit(data: unknown): string {
  let json = JSON.stringify(data);
  if (json.length <= MAX_TEXT || !isObject(data)) return json.length <= MAX_TEXT ? json : JSON.stringify({ truncated: true });
  const copy: Args = { ...data };
  for (;;) {
    const lists = Object.entries(copy).filter((e): e is [string, unknown[]] => Array.isArray(e[1]) && e[1].length > 0);
    if (lists.length === 0) return JSON.stringify({ truncated: true });
    const longest = lists.reduce((a, b) => (b[1].length > a[1].length ? b : a));
    copy[longest[0]] = longest[1].slice(0, -1);
    copy.truncated = true;
    json = JSON.stringify(copy);
    if (json.length <= MAX_TEXT) return json;
  }
}

function refusalText(admission: Admission): string {
  switch (admission.reason) {
    case "scope":
    case "role":
    case "token_invalid":
    case "not_a_member":
    case "level_off":
      return NOT_ALLOWED;
    default:
      return UNAVAILABLE;
  }
}

const TOOLS: Record<string, Tool> = {
  search_records: {
    description: "Search contacts, companies, deals and notes by words.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: { query: { type: "string", minLength: 1, maxLength: 200 }, limit: { type: "integer", minimum: 1, maximum: 20, default: 10 } },
    },
    prepare(args) {
      const query = text(args, "query", 1, 200);
      const limit = optionalInt(args, "limit", 1, 20, 10);
      return {
        cls: "read",
        run: async (tx) => {
          const q = tsQuery(query);
          const rows = q ? await searchRecords(tx, q, limit) : [];
          return { data: { hits: rows.map((h) => ({ kind: h.kind, id: h.id, title: h.title, snippet: h.text.slice(0, 200) })) } };
        },
      };
    },
  },
  get_record: {
    description: "Get one contact, company or deal with the newest evidence for each field.",
    inputSchema: {
      type: "object",
      required: ["type", "id"],
      properties: { type: { type: "string", enum: Object.keys(RECORD_TYPES) }, id: { type: "string", format: "uuid" } },
    },
    prepare(args) {
      const type = oneOf(args, "type", ["contact", "company", "deal"] as const);
      const id = args.id;
      if (typeof id !== "string") throw invalidParams("id is required");
      if (!UUID.test(id)) return { fail: "not found" };
      return {
        cls: "read",
        run: async (tx) => {
          const record = await getRecord(tx, type, id);
          if (!record) return { fail: "not found" };
          const table = RECORD_TYPES[type];
          const evidence = await listFieldEvidence(tx, table, id, RECORD_FIELDS[table] ?? []);
          return { data: { type, record, evidence } };
        },
      };
    },
  },
  ask: {
    description: "Ask a question answered from the workspace's own records, with citations.",
    inputSchema: { type: "object", required: ["question"], properties: { question: { type: "string", minLength: 1, maxLength: 500 } } },
    prepare(args, deps) {
      const question = text(args, "question", 1, 500);
      return {
        cls: "read",
        late: async (auth) => {
          try {
            const view = await answerQuestion(
              { pool: deps.pool, ai: deps.ai },
              { workspaceId: auth.workspaceId, userId: auth.userId, question },
            );
            return { data: view };
          } catch (e) {
            return { fail: e instanceof AskError && e.code === "ask_not_allowed" ? NOT_ALLOWED : UNAVAILABLE };
          }
        },
      };
    },
  },
  list_proposals: {
    description: "List proposals, newest first, without their payload. Members and admins only.",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["pending", "approved", "rejected", "done", "undone"] },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
        cursor: { type: "string" },
      },
    },
    prepare(args) {
      const limit = optionalInt(args, "limit", 1, 50, 20);
      const { status, cursor } = args;
      if (status !== undefined && typeof status !== "string") throw invalidParams("status must be a string");
      if (cursor !== undefined && typeof cursor !== "string") throw invalidParams("cursor must be a string");
      const parsed = parseProposalQuery({ status, limit: String(limit), cursor }, false);
      if (!parsed.ok) {
        if (parsed.error === "invalid_cursor") return { fail: "invalid_cursor" };
        throw invalidParams("invalid status");
      }
      return {
        cls: "read",
        run: async (tx, auth) => {
          const page = await listProposals(tx, auth.userId, parsed.query);
          if (page.kind === "forbidden") return { fail: NOT_ALLOWED };
          return { data: { proposals: page.proposals, next: page.nextCursor } };
        },
      };
    },
  },
  decide_proposal: {
    description: "Reject a pending proposal. Approving is refused: a person approves in the app.",
    inputSchema: {
      type: "object",
      required: ["id", "decision"],
      properties: { id: { type: "string", format: "uuid" }, decision: { type: "string", enum: ["approve", "reject"] } },
    },
    prepare(args) {
      const decision = oneOf(args, "decision", ["approve", "reject"] as const);
      const id = args.id;
      if (typeof id !== "string") throw invalidParams("id is required");
      if (decision === "approve") return { fail: "person_approval_required: a person approves this in the app" };
      return {
        cls: "internal_write",
        run: async (tx, auth) => {
          const outcome = await rejectProposal(tx, id, auth.userId);
          if (outcome === "rejected") return { data: { id, status: "rejected" } };
          return { fail: outcome === "not_found" ? "not found" : "not_pending" };
        },
      };
    },
  },
  propose_change: {
    description: "Store a pending proposal with its evidence; a person decides. The agent never executes the action.",
    inputSchema: {
      type: "object",
      required: ["action_class", "summary", "source_type", "source_id", "payload"],
      properties: {
        action_class: { type: "string", enum: PROPOSAL_CLASSES },
        summary: { type: "string", minLength: 1, maxLength: 300 },
        source_type: { type: "string", enum: ["message", "event", "note"] },
        source_id: { type: "string", format: "uuid" },
        payload: { type: "object" },
      },
    },
    prepare(args, deps, auth) {
      const actionClass = oneOf(args, "action_class", PROPOSAL_CLASSES);
      const summary = text(args, "summary", 1, 300);
      const sourceType = oneOf(args, "source_type", ["message", "event", "note"] as const);
      const sourceId = args.source_id;
      if (typeof sourceId !== "string" || !UUID.test(sourceId)) throw invalidParams("source_id must be a uuid");
      const payload = args.payload;
      if (!isObject(payload) || Buffer.byteLength(JSON.stringify(payload)) > MAX_PAYLOAD_BYTES) {
        throw invalidParams("payload must be an object under 8 KB");
      }
      const dedupeKey = createHmac("sha256", deps.session.secret)
        .update(`mcp-proposal:${auth.actor.tokenId}:${canonical({ actionClass, summary, sourceType, sourceId, payload })}`)
        .digest("hex");
      return {
        cls: actionClass,
        run: async (tx) => {
          const found = sourceType === "note" ? await hasNoteSource(tx, "note", sourceId) : await hasCaptureSource(tx, sourceType, sourceId);
          if (!found) throw invalidParams("source_not_found");
          const stored = await createProposal(tx, { actionClass, payload, summary, sourceType, sourceId, evidenceQuote: summary, dedupeKey });
          return { data: { id: stored.id, status: stored.status } };
        },
      };
    },
  },
};

const publicOrigin = (): string => {
  try {
    return new URL(process.env.PUBLIC_URL ?? "").origin;
  } catch {
    return "";
  }
};

export function mcpRoutes(deps: McpDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const rpcError = (c: Context, id: unknown, code: number, message: string, status: 200 | 400 = 200) =>
    c.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }, status);
  const result = (c: Context, id: unknown, value: unknown) => c.json({ jsonrpc: "2.0", id, result: value });

  const toolResult = (out: Out) =>
    "fail" in out
      ? { isError: true, content: [{ type: "text", text: out.fail }] }
      : { content: [{ type: "text", text: fit(out.data) }] };

  async function callTool(params: unknown, auth: Authed): Promise<Out> {
    const name = isObject(params) ? params.name : undefined;
    const tool = typeof name === "string" && Object.hasOwn(TOOLS, name) ? TOOLS[name] : undefined;
    if (!tool) throw invalidParams("unknown tool");
    const rawArgs = isObject(params) ? params.arguments : undefined;
    if (rawArgs !== undefined && !isObject(rawArgs)) throw invalidParams("arguments must be an object");
    const prepared = tool.prepare(rawArgs ?? {}, deps, auth);
    if ("fail" in prepared) return prepared;
    try {
      const outcome = await withWorkspace(
        deps.pool,
        auth.workspaceId,
        async (tx): Promise<Out | null> => {
          const admission = await admit(tx, { workspaceId: auth.workspaceId, actor: auth.actor, actionClass: prepared.cls });
          if (admission.decision === "refuse") return { fail: refusalText(admission) };
          return "run" in prepared ? prepared.run(tx, auth) : null;
        },
        { kind: "agent", id: auth.actor.tokenId },
      );
      if (outcome) return outcome;
      return "late" in prepared ? await prepared.late(auth) : { fail: UNAVAILABLE };
    } catch (e) {
      if (e instanceof RpcError) throw e;
      return { fail: UNAVAILABLE };
    }
  }

  app.get("/mcp", (c) => {
    c.header("Allow", "POST");
    return c.json({ error: "method_not_allowed" }, 405);
  });

  app.post("/mcp", async (c) => {
    const origin = c.req.header("origin");
    if (origin !== undefined && origin !== publicOrigin()) return c.json({ error: "forbidden" }, 403);

    const bearer = /^Bearer (\S+)$/i.exec(c.req.header("authorization") ?? "");
    const auth = bearer?.[1] ? await authenticateAgentToken(deps.pool, bearer[1], deps.session) : ({ kind: "invalid" } as const);
    if (auth.kind === "invalid") {
      c.header("WWW-Authenticate", "Bearer");
      return c.json({ error: "unauthorized" }, 401);
    }
    if (auth.kind === "unavailable") return c.json({ error: "unavailable" }, 503);

    let message: unknown;
    try {
      message = JSON.parse(await c.req.text());
    } catch {
      return rpcError(c, null, -32700, "parse error", 400);
    }
    if (!isObject(message) || message.jsonrpc !== "2.0") return rpcError(c, null, -32600, "invalid request", 400);
    if (typeof message.method !== "string") {
      return "result" in message || "error" in message ? c.body(null, 202) : rpcError(c, message.id, -32600, "invalid request", 400);
    }
    if (!("id" in message)) return c.body(null, 202);
    const { id, method } = message;
    const params = message.params;

    try {
      switch (method) {
        case "initialize": {
          const asked = isObject(params) ? params.protocolVersion : undefined;
          return result(c, id, {
            protocolVersion: PROTOCOLS.find((p) => p === asked) ?? PROTOCOLS[0],
            capabilities: { tools: {} },
            serverInfo: { name: "mycrm", version: "1.0.0" },
          });
        }
        case "ping":
          return result(c, id, {});
        case "tools/list":
          return result(c, id, {
            tools: Object.entries(TOOLS).map(([name, t]) => ({ name, description: t.description, inputSchema: t.inputSchema })),
          });
        case "tools/call":
          return result(c, id, toolResult(await callTool(params, auth)));
        default:
          return rpcError(c, id, -32601, "method not found");
      }
    } catch (e) {
      if (e instanceof RpcError) return rpcError(c, id, e.code, e.message);
      return rpcError(c, id, -32603, "internal error");
    }
  });

  return app;
}
