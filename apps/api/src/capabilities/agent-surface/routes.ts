import { randomBytes } from "node:crypto";
import { Hono } from "hono";
import type { AgentScope, AgentTokenView } from "@mycrm/shared";
import { withWorkspace, type SessionContext } from "../workspaces";
import { TOKEN_PREFIX, hashAgentToken } from "./authenticate";
import type { AgentTokenDeps } from "./types";

const SCOPES: readonly AgentScope[] = ["read", "draft", "write", "send"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_MICROS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const PAGE = 50;

type Row = {
  id: string;
  name: string;
  scopes: AgentScope[];
  prefix: string;
  created_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
  cursor_ts?: string;
};

const view = (r: Row): AgentTokenView => ({
  id: r.id,
  name: r.name,
  scopes: r.scopes,
  prefix: r.prefix,
  createdAt: r.created_at.toISOString(),
  expiresAt: r.expires_at.toISOString(),
  revokedAt: r.revoked_at ? r.revoked_at.toISOString() : null,
});

type Input = { name: string; scopes: AgentScope[]; expiresInDays: number };

function parseInput(body: unknown): Input | null {
  if (typeof body !== "object" || body === null) return null;
  const { name, scopes, expiresInDays = 90 } = body as Record<string, unknown>;
  if (typeof name !== "string") return null;
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > 80) return null;
  if (!Array.isArray(scopes) || scopes.length === 0) return null;
  const known = scopes.filter((s): s is AgentScope => SCOPES.some((k) => k === s));
  if (known.length !== scopes.length) return null;
  if (typeof expiresInDays !== "number" || !Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 365) return null;
  return { name: trimmed, scopes: [...new Set(known)], expiresInDays };
}

function readCursor(raw: string): { at: string; id: string } | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (typeof parsed !== "object" || parsed === null) return null;
    const { at, id } = parsed as Record<string, unknown>;
    if (typeof at !== "string" || typeof id !== "string" || !ISO_MICROS.test(at) || !UUID.test(id)) return null;
    return { at, id };
  } catch {
    return null;
  }
}

const COLUMNS = "id, name, scopes, prefix, created_at, expires_at, revoked_at";

export function agentTokenRoutes(deps: AgentTokenDeps) {
  const app = new Hono<{ Variables: { session: SessionContext } }>();

  app.post("/settings/agent-tokens", async (c) => {
    const s = c.get("session");
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid_request" }, 400);
    }
    const input = parseInput(body);
    if (!input) return c.json({ error: "invalid_request" }, 400);
    const secret = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
    try {
      const row = await withWorkspace(
        deps.pool,
        s.workspaceId,
        async (client) => {
          const r = await client.query<Row>(
            `insert into agent_tokens (workspace_id, user_id, name, scopes, token_hash, prefix, expires_at)
             values ($1, $2, $3, $4, $5, $6, now() + $7 * interval '1 day')
             returning ${COLUMNS}`,
            [s.workspaceId, s.userId, input.name, input.scopes, hashAgentToken(secret, deps.session.secret), secret.slice(0, 12), input.expiresInDays],
          );
          return r.rows[0];
        },
        { kind: "person", id: s.userId },
      );
      if (!row) return c.json({ error: "unavailable" }, 503);
      return c.json({ ...view(row), secret }, 201);
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  app.get("/settings/agent-tokens", async (c) => {
    const s = c.get("session");
    const raw = c.req.query("cursor");
    const cursor = raw === undefined ? null : readCursor(raw);
    if (raw !== undefined && !cursor) return c.json({ error: "invalid_cursor" }, 400);
    try {
      const rows = await withWorkspace(
        deps.pool,
        s.workspaceId,
        async (client) => {
          const r = await client.query<Row>(
            `select ${COLUMNS},
                    to_char(created_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_ts
               from agent_tokens
              where user_id = $1
                and ($2::timestamptz is null or (created_at, id) < ($2::timestamptz, $3::uuid))
              order by created_at desc, id desc
              limit ${PAGE + 1}`,
            [s.userId, cursor?.at ?? null, cursor?.id ?? null],
          );
          return r.rows;
        },
        { kind: "person", id: s.userId },
      );
      const page = rows.slice(0, PAGE);
      const last = page[page.length - 1];
      const next =
        rows.length > PAGE && last?.cursor_ts
          ? Buffer.from(JSON.stringify({ at: last.cursor_ts, id: last.id })).toString("base64url")
          : null;
      return c.json({ tokens: page.map(view), next });
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  app.delete("/settings/agent-tokens/:id", async (c) => {
    const s = c.get("session");
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    try {
      const found = await withWorkspace(
        deps.pool,
        s.workspaceId,
        async (client) => {
          const seen = await client.query("select id from agent_tokens where id = $1", [id]);
          if (seen.rows.length === 0) return false;
          await client.query("update agent_tokens set revoked_at = now() where id = $1 and revoked_at is null", [id]);
          return true;
        },
        { kind: "person", id: s.userId },
      );
      if (!found) return c.json({ error: "not_found" }, 404);
      return c.body(null, 204);
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  return app;
}
