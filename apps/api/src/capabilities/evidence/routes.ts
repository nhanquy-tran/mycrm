import { Hono, type Context } from "hono";
import type pg from "pg";
import type { FieldEvidenceView, HistoryEntry } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { withWorkspace } from "../workspaces";
import { pgEvidenceStore, RECORD_TABLES, type EvidenceStore, type EvidenceView } from "./store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const HISTORY_FIELDS: Record<string, readonly string[]> = {
  contacts: ["firstName", "lastName", "email", "phone", "title"],
  companies: ["name", "domain"],
};
const CURSOR_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const TIME_SQL = `to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

type HistoryRow = {
  id: string;
  kind: "ai" | "person";
  value: string | null;
  source_type: string | null;
  source_id: string | null;
  quote: string | null;
  model: string | null;
  task: string | null;
  confidence: string | null;
  edited_by: string | null;
  start_seconds: number | null;
  ts: string;
};

const toEntry = (r: HistoryRow): HistoryEntry =>
  r.kind === "ai"
    ? {
        id: r.id,
        kind: "ai",
        value: r.value,
        sourceType: r.source_type as Extract<HistoryEntry, { kind: "ai" }>["sourceType"],
        sourceId: r.source_id ?? "",
        quote: r.quote,
        model: r.model ?? "",
        task: r.task ?? "",
        confidence: Number(r.confidence),
        startSeconds: r.start_seconds,
        createdAt: r.ts,
      }
    : { id: r.id, kind: "person", value: r.value, editedBy: r.edited_by, createdAt: r.ts };

const toView = (r: EvidenceView): FieldEvidenceView => ({
  ...(r.startSeconds !== undefined && { startSeconds: r.startSeconds }),
  value: r.value,
  quote: r.quote,
  quoteRemoved: r.quote === null,
  model: r.model,
  task: r.task,
  sourceType: r.sourceType as FieldEvidenceView["sourceType"],
  confidence: r.confidence,
  createdAt: r.createdAt,
});

export function evidenceRoutes(pool: pg.Pool, store: EvidenceStore = pgEvidenceStore(pool)): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const valueRoute = (many: boolean) => async (c: Context<AppEnv>) => {
    c.header("cache-control", "no-store");
    const recordTable = c.req.query("recordTable") ?? "";
    const recordId = c.req.query("recordId") ?? "";
    const field = c.req.query("field") ?? "";
    if (
      !(RECORD_TABLES as readonly string[]).includes(recordTable) ||
      !UUID.test(recordId) ||
      field.trim() === "" ||
      field.length > 100
    ) {
      return c.json({ error: "invalid_request" }, 400);
    }
    try {
      const rows = await store.listValues(c.get("session").workspaceId, { recordTable, recordId, field });
      if (many) return c.json({ values: rows.map(toView) });
      const newest = rows[0];
      return c.json({ value: newest ? toView(newest) : null });
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  };

  app.get("/evidence/value", valueRoute(false));
  app.get("/evidence/values", valueRoute(true));

  app.get("/records/:table/:id/fields/:field/history", async (c) => {
    c.header("cache-control", "no-store");
    const table = c.req.param("table");
    const id = c.req.param("id");
    const field = c.req.param("field");
    if (!Object.hasOwn(HISTORY_FIELDS, table) || !HISTORY_FIELDS[table]?.includes(field) || !UUID.test(id)) {
      return c.json({ error: "not_found" }, 404);
    }
    const limitRaw = c.req.query("limit");
    let limit = 20;
    if (limitRaw !== undefined) {
      limit = /^\d{1,3}$/.test(limitRaw) ? Number(limitRaw) : 0;
      if (limit < 1 || limit > 100) return c.json({ error: "invalid_request" }, 400);
    }
    let curTime: string | null = null;
    let curId: string | null = null;
    const cursor = c.req.query("cursor");
    if (cursor !== undefined) {
      const [t, i, ...rest] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
      if (rest.length > 0 || !t || !i || !CURSOR_TIME.test(t) || !UUID.test(i)) {
        return c.json({ error: "invalid_cursor" }, 400);
      }
      curTime = t;
      curId = i;
    }
    const where = `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
      and record_table = $1 and record_id = $2 and field = $3
      and ($4::text is null or (created_at, id) < ($4::timestamptz, $5::uuid))`;
    const sql = `select * from (
      (select id, 'ai' as kind, value, source_type, source_id, quote, model, task, confidence::text as confidence,
              null::uuid as edited_by, start_seconds, created_at, ${TIME_SQL} as ts
         from field_values where ${where} order by created_at desc, id desc limit $6)
      union all
      (select id, 'person' as kind, value, null, null, null, null, null, null,
              edited_by, null::integer, created_at, ${TIME_SQL} as ts
         from person_edits where ${where} order by created_at desc, id desc limit $6)
    ) h order by created_at desc, id desc limit $6`;
    try {
      const rows = await withWorkspace(pool, c.get("session").workspaceId, async (client) => {
        const res = await client.query<HistoryRow>(sql, [table, id, field, curTime, curId, limit + 1]);
        return res.rows;
      });
      const page = rows.slice(0, limit);
      const last = rows.length > limit ? page[page.length - 1] : undefined;
      const next = last ? Buffer.from(`${last.ts}|${last.id}`).toString("base64url") : null;
      return c.json({ items: page.map(toEntry), next });
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  return app;
}
