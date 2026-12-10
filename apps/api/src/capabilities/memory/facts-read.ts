import type { FactEntry, FactsPage } from "@mycrm/shared";
import type pg from "pg";
import { withWorkspace } from "../workspaces";
import { MemoryError } from "./store";

export type FactsPageQuery = { subjectType: string; subjectId: string; asOf?: string; cursor?: string };

const PAGE_LIMIT = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const SUBJECT_TABLES: Record<string, string> = { contacts: "contacts", companies: "companies", deals: "deals" };

type Row = {
  id: string;
  predicate: string;
  object: string;
  valid_from: Date;
  valid_to: Date | null;
  retired_at: Date | null;
  source: "person" | "ai";
  cursor_ts: string;
  confidence: string | null;
  model: string | null;
  source_type: string | null;
  quote: string | null;
  quote_removed: boolean | null;
};

const toEntry = (r: Row): FactEntry => {
  const entry: FactEntry = {
    id: r.id,
    predicate: r.predicate,
    object: r.object,
    validFrom: r.valid_from.toISOString(),
    validTo: r.valid_to ? r.valid_to.toISOString() : null,
    retiredAt: r.retired_at ? r.retired_at.toISOString() : null,
    source: r.source,
  };
  if (r.source === "ai") {
    entry.confidence = r.confidence === null ? null : Number(r.confidence);
    entry.model = r.model;
    entry.sourceType = r.source_type;
    entry.quote = r.quote;
    entry.sourceRemoved = r.quote_removed === true;
  }
  return entry;
};

export async function listFactsPage(pool: pg.Pool, workspaceId: string, query: FactsPageQuery): Promise<FactsPage> {
  const table = Object.hasOwn(SUBJECT_TABLES, query.subjectType) ? SUBJECT_TABLES[query.subjectType] : undefined;
  if (!table || !UUID.test(query.subjectId)) throw new MemoryError("subject_not_found");
  let asOf: Date | null = null;
  if (query.asOf !== undefined) {
    asOf = new Date(query.asOf);
    if (Number.isNaN(asOf.getTime())) throw new MemoryError("invalid_as_of");
  }
  let curTime: string | null = null;
  let curId: string | null = null;
  if (query.cursor !== undefined) {
    const m = CURSOR.exec(query.cursor);
    if (!m) throw new MemoryError("invalid_cursor");
    curTime = m[1] ?? null;
    curId = m[2] ?? null;
  }

  try {
    const rows = await withWorkspace(pool, workspaceId, async (client) => {
      // table comes from the allowlist above
      const subject = await client.query(`select 1 from ${table} where id = $1 and workspace_id = $2`, [
        query.subjectId,
        workspaceId,
      ]);
      if (subject.rows.length === 0) throw new MemoryError("subject_not_found");
      const res = await client.query<Row>(
        `select f.id, f.predicate, f.object, f.valid_from, f.valid_to, f.retired_at, f.source,
                to_char(f.recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_ts,
                v.confidence::text as confidence, v.model, v.source_type, v.quote,
                (v.quote_removed_at is not null) as quote_removed
           from facts f
           left join field_values v on v.id = f.evidence_id and v.workspace_id = f.workspace_id
          where f.workspace_id = $1 and f.subject_type = $2 and f.subject_id = $3
            and ($4::timestamptz is null or (f.valid_from <= $4::timestamptz and (f.valid_to is null or f.valid_to > $4::timestamptz)))
            and ($5::timestamptz is null or (f.recorded_at, f.id) < ($5::timestamptz, $6::uuid))
          order by f.recorded_at desc, f.id desc
          limit $7`,
        [workspaceId, query.subjectType, query.subjectId, asOf, curTime, curId, PAGE_LIMIT + 1],
      );
      return res.rows;
    });
    const page = rows.slice(0, PAGE_LIMIT);
    const last = page[page.length - 1];
    const next = rows.length > PAGE_LIMIT && last ? `${last.cursor_ts}_${last.id}` : null;
    return { items: page.map(toEntry), next };
  } catch (err) {
    if (err instanceof MemoryError) throw err;
    throw new MemoryError("memory_unavailable");
  }
}
