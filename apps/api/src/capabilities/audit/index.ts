import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import type pg from "pg";
import type { Actor, ActorKind, AuditEventView } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { entitlements, getWorkspacePlanWith } from "../plans";
import { streamAuditCsv } from "./export";
import { requireRole, withAppRole, withWorkspace, type SessionConfig } from "../workspaces";

export { listRowChanges } from "./row-changes";

export async function recordRefusedSend(pool: pg.Pool, workspaceId: string, actor: Actor, reason: string): Promise<void> {
  await withWorkspace(
    pool,
    workspaceId,
    (c) =>
      c.query(
        `insert into audit_events (workspace_id, actor_kind, actor_id, operation, table_name, row_id, changed_columns)
         values ($1, $2, $3, 'insert', 'send_guard', $4, $5)`,
        [workspaceId, actor.kind, actor.id, randomUUID(), [reason]],
      ),
    actor,
  );
}

/** One audit event for an applied import batch; carries ids and counts only, never cell text. Runs in the caller's transaction. */
export async function recordImportApply(client: Pick<pg.PoolClient, "query">, workspaceId: string, actor: Actor, batchId: string): Promise<void> {
  await client.query(
    `insert into audit_events (workspace_id, actor_kind, actor_id, operation, table_name, row_id, changed_columns)
     values ($1, $2, $3, 'update', 'import_apply', $4, $5)`,
    [workspaceId, actor.kind, actor.id, batchId, ["status"]],
  );
}

/** One audit event for an undone import batch; carries the batch id only, never cell text. Runs in the caller's transaction. */
export async function recordImportUndo(client: Pick<pg.PoolClient, "query">, workspaceId: string, actor: Actor, batchId: string): Promise<void> {
  await client.query(
    `insert into audit_events (workspace_id, actor_kind, actor_id, operation, table_name, row_id, changed_columns)
     values ($1, $2, $3, 'update', 'import_undo', $4, $5)`,
    [workspaceId, actor.kind, actor.id, batchId, ["status"]],
  );
}

export type AuditQuery = {
  actorKind?: ActorKind;
  actorId?: string;
  table?: string;
  from?: Date;
  to?: Date;
  before?: { occurredAt: string; id: string };
  limit: number;
};

// the six export columns plus the row key; `time` is UTC microsecond text and `id` the bigint as text, together the keyset cursor
export type AuditExportRow = {
  id: string;
  time: string;
  actor_kind: ActorKind;
  actor_id: string | null;
  action: "insert" | "update" | "delete";
  record_type: string;
  record_id: string;
};

export type AuditExportQuery = { from: Date; to: Date; after?: { occurredAt: string; id: string }; limit: number };

export type AuditStore = {
  // returns up to query.limit + 1 events, newest first; the route derives nextCursor
  list(workspaceId: string, query: AuditQuery): Promise<AuditEventView[]>;
  // from <= time < to, oldest first by (occurred_at, id), after the cursor, at most query.limit rows
  exportBatch(workspaceId: string, query: AuditExportQuery): Promise<AuditExportRow[]>;
};

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const KINDS: readonly string[] = ["person", "agent", "system"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TABLE = /^[a-z_][a-z0-9_]{0,62}$/;
const ISO = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})?)?$/;
const MICRO_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const BIGINT = /^\d{1,18}$/;
const MAX_EXPORT_MS = 31 * 24 * 60 * 60 * 1000;

function encodeCursor(event: AuditEventView): string {
  return Buffer.from(JSON.stringify({ t: event.occurredAt, i: event.id })).toString("base64url");
}

function decodeCursor(value: string): { occurredAt: string; id: string } | null {
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as { t?: unknown; i?: unknown };
    if (typeof parsed.t === "string" && typeof parsed.i === "string" && MICRO_ISO.test(parsed.t) && BIGINT.test(parsed.i)) {
      return { occurredAt: parsed.t, id: parsed.i };
    }
  } catch {
    // falls through to invalid
  }
  return null;
}

function parseDate(value: string): Date | null {
  if (!ISO.test(value)) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseQuery(q: Record<string, string | undefined>): AuditQuery | null {
  const query: AuditQuery = { limit: DEFAULT_LIMIT };
  if (q.limit !== undefined) {
    if (!/^\d{1,3}$/.test(q.limit)) return null;
    const n = Number(q.limit);
    if (n < 1 || n > MAX_LIMIT) return null;
    query.limit = n;
  }
  if (q.actorKind !== undefined) {
    if (!KINDS.includes(q.actorKind)) return null;
    query.actorKind = q.actorKind as ActorKind;
  }
  if (q.actorId !== undefined) {
    if (!UUID.test(q.actorId)) return null;
    query.actorId = q.actorId;
  }
  if (q.table !== undefined) {
    if (!TABLE.test(q.table)) return null;
    query.table = q.table;
  }
  for (const key of ["from", "to"] as const) {
    const raw = q[key];
    if (raw === undefined) continue;
    const d = parseDate(raw);
    if (!d) return null;
    query[key] = d;
  }
  if (q.before !== undefined) {
    const cursor = decodeCursor(q.before);
    if (!cursor) return null;
    query.before = cursor;
  }
  return query;
}

export function pgAuditStore(pool: pg.Pool): AuditStore {
  return {
    async exportBatch(workspaceId, query) {
      const params: unknown[] = [];
      const bind = (value: unknown) => `$${params.push(value)}`;
      const where = [`e.occurred_at >= ${bind(query.from.toISOString())}::timestamptz`, `e.occurred_at < ${bind(query.to.toISOString())}::timestamptz`];
      if (query.after) {
        where.push(`(e.occurred_at, e.id) > (${bind(query.after.occurredAt)}::timestamptz, ${bind(query.after.id)}::bigint)`);
      }
      const sql = `
        select e.id::text as id,
               to_char(e.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as time,
               e.actor_kind, e.actor_id::text as actor_id, e.operation as action,
               e.table_name as record_type, e.row_id::text as record_id
        from audit_events e
        where ${where.join(" and ")}
        order by e.occurred_at, e.id
        limit ${bind(query.limit)}`;
      return withWorkspace(pool, workspaceId, async (client) => (await client.query<AuditExportRow>(sql, params)).rows);
    },
    async list(workspaceId, query) {
      const params: unknown[] = [];
      const where: string[] = [];
      const bind = (value: unknown) => `$${params.push(value)}`;
      if (query.actorKind) where.push(`e.actor_kind = ${bind(query.actorKind)}`);
      if (query.actorId) where.push(`e.actor_id = ${bind(query.actorId)}::uuid`);
      if (query.table) where.push(`e.table_name = ${bind(query.table)}`);
      if (query.from) where.push(`e.occurred_at >= ${bind(query.from.toISOString())}::timestamptz`);
      if (query.to) where.push(`e.occurred_at <= ${bind(query.to.toISOString())}::timestamptz`);
      if (query.before) {
        where.push(`(e.occurred_at, e.id) < (${bind(query.before.occurredAt)}::timestamptz, ${bind(query.before.id)}::bigint)`);
      }
      const limit = bind(query.limit + 1);
      const sql = `
        select e.id::text as id,
               to_char(e.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as occurred_at,
               e.actor_kind, e.actor_id, u.display_name as actor_name, u.email as actor_email,
               e.operation, e.table_name, e.row_id, e.changed_columns
        from audit_events e
        left join users u on u.id = e.actor_id
        ${where.length ? `where ${where.join(" and ")}` : ""}
        order by e.occurred_at desc, e.id desc
        limit ${limit}`;
      return withWorkspace(pool, workspaceId, async (client) => {
        const r = await client.query(sql, params);
        return (
          r.rows as {
            id: string;
            occurred_at: string;
            actor_kind: ActorKind;
            actor_id: string | null;
            actor_name: string | null;
            actor_email: string | null;
            operation: AuditEventView["operation"];
            table_name: string;
            row_id: string;
            changed_columns: string[];
          }[]
        ).map((row) => ({
          id: row.id,
          occurredAt: row.occurred_at,
          actorKind: row.actor_kind,
          actorId: row.actor_id,
          actorName: row.actor_name ?? row.actor_email,
          operation: row.operation,
          table: row.table_name,
          rowId: row.row_id,
          changedColumns: row.changed_columns,
        }));
      });
    },
  };
}

export function auditRoutes(pool: pg.Pool, _config: SessionConfig, store: AuditStore = pgAuditStore(pool)): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.get("/audit", requireRole("admin"), async (c) => {
    const query = parseQuery(c.req.query());
    if (!query) return c.json({ error: "invalid_request" }, 400);
    try {
      const rows = await store.list(c.get("session").workspaceId, query);
      const events = rows.slice(0, query.limit);
      const last = events[events.length - 1];
      const nextCursor = rows.length > query.limit && last ? encodeCursor(last) : null;
      return c.json({ events, nextCursor });
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });
  app.get("/audit/export", requireRole("admin"), async (c) => {
    c.header("cache-control", "no-store");
    const session = c.get("session");
    let allowed: boolean;
    try {
      allowed = entitlements(await withWorkspace(pool, session.workspaceId, (client) => getWorkspacePlanWith(client))).auditExport;
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
    if (!allowed) return c.json({ error: "plan_limit" }, 403);
    const { from: rawFrom, to: rawTo } = c.req.query();
    const from = rawFrom === undefined ? null : parseDate(rawFrom);
    const to = rawTo === undefined ? null : parseDate(rawTo);
    if (!from || !to || to.getTime() <= from.getTime() || to.getTime() - from.getTime() > MAX_EXPORT_MS) {
      return c.json({ error: "invalid_request" }, 400);
    }
    try {
      await withWorkspace(
        pool,
        session.workspaceId,
        (client) =>
          client.query(
            `insert into audit_events (workspace_id, actor_kind, actor_id, operation, table_name, row_id, changed_columns)
             values ($1, 'person', $2, 'insert', 'audit_export', $3, '{}')`,
            [session.workspaceId, session.userId, randomUUID()],
          ),
        { kind: "person", id: session.userId },
      );
      const body = await streamAuditCsv(store, { workspaceId: session.workspaceId, from, to });
      const day = (d: Date) => d.toISOString().slice(0, 10);
      return new Response(body, {
        status: 200,
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="audit-${day(from)}-${day(to)}.csv"`,
          "cache-control": "no-store",
        },
      });
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });
  return app;
}

// tables not audited, each with its reason: the log itself, and authentication state written on every sign-in
const EXCEPTIONS = ["audit_events", "sessions"];

// findings look like "no audit trigger: widgets"
export async function checkAuditCoverage(pool: pg.Pool, schema = "public"): Promise<string[]> {
  const r = await withAppRole(pool, (client) => client.query(
    `select c.relname from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = $1 and c.relkind in ('r', 'p')
       and (c.relname = 'workspaces' or exists (
         select 1 from pg_attribute a
         where a.attrelid = c.oid and a.attname = 'workspace_id' and a.attnum > 0 and not a.attisdropped))
       and c.relname <> all($2::text[])
       and not exists (
         select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid
         where t.tgrelid = c.oid and not t.tgisinternal and p.proname = 'audit_row_change'
           and (t.tgtype & 29) = 29 and (t.tgtype & 2) = 0)
     order by c.relname`,
    [schema, EXCEPTIONS],
  ));
  return (r.rows as { relname: string }[]).map((row) => `no audit trigger: ${row.relname}`);
}
