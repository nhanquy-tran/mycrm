import type pg from "pg";
import type { Actor } from "@mycrm/shared";
import { withWorkspace } from "../workspaces";

export const RECORD_TABLES = ["contacts", "companies", "deals"] as const;

export const RECORD_FIELDS: Record<string, readonly string[]> = {
  contacts: ["firstName", "lastName", "email", "phone", "title", "companyId"],
  companies: ["name", "domain"],
  deals: ["name", "stageId", "companyId", "contactId", "amount"],
};

export type EvidenceInput = {
  recordTable: string;
  recordId: string;
  field: string;
  value: string | null;
  sourceType: string;
  sourceId: string;
  quote: string;
  model: string;
  task: string;
  confidence: number;
  startSeconds?: number;
};

export type EvidenceView = Omit<EvidenceInput, "quote" | "startSeconds"> & {
  id: string;
  createdAt: string;
  quote: string | null;
  startSeconds?: number | null;
};

export type PersonEditInput = { recordTable: string; recordId: string; field: string; value: string | null };

export type WinningValue = {
  value: string | null;
  source: "person" | "ai";
  createdAt: string;
  editedBy?: string | null;
  evidence?: EvidenceView;
};

export const DEFAULT_CONFIDENCE_THRESHOLD = 0.75;

export type ReviewItemView = EvidenceView;

export type EvidenceStore = {
  recordValue(
    workspaceId: string,
    input: EvidenceInput,
    options?: { threshold?: number; actor?: Actor },
  ): Promise<{ outcome: "written" | "queued"; duplicate: boolean }>;
  listReviewItems(
    workspaceId: string,
    page: { limit?: number; cursor?: string },
  ): Promise<{ items: ReviewItemView[]; nextCursor: string | null }>;
  recordPersonEdit(workspaceId: string, input: PersonEditInput, actor: Actor): Promise<void>;
  getWinningValue(
    workspaceId: string,
    query: { recordTable: string; recordId: string; field: string },
  ): Promise<WinningValue | null>;
  insertValue(workspaceId: string, input: EvidenceInput, actor?: Actor): Promise<EvidenceView>;
  listValues(
    workspaceId: string,
    query: { recordTable: string; recordId: string; field: string },
  ): Promise<EvidenceView[]>;
};

export type EvidenceTx = {
  recordPersonEdit(workspaceId: string, input: PersonEditInput, actor: Actor): Promise<void>;
  getWinningValue(
    workspaceId: string,
    query: { recordTable: string; recordId: string; field: string },
  ): Promise<WinningValue | null>;
  insertValue(workspaceId: string, input: EvidenceInput): Promise<EvidenceView>;
  findValue(
    workspaceId: string,
    query: { recordTable: string; recordId: string; field: string; sourceId: string; value: string; sourceType?: string },
  ): Promise<EvidenceView | null>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SOURCE_TYPES: readonly string[] = ["message", "event", "transcript", "note"];
const SYSTEM: Actor = { kind: "system", id: null };

type Row = {
  id: string;
  record_table: string;
  record_id: string;
  field: string;
  value: string | null;
  source_type: string;
  source_id: string;
  quote: string | null;
  model: string;
  task: string;
  confidence: string;
  created_at: Date;
  start_seconds?: number | null;
};

const COLUMNS =
  "id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence, created_at, start_seconds";

const toView = (r: Row): EvidenceView => ({
  id: r.id,
  recordTable: r.record_table,
  recordId: r.record_id,
  field: r.field,
  value: r.value,
  sourceType: r.source_type,
  sourceId: r.source_id,
  quote: r.quote,
  model: r.model,
  task: r.task,
  confidence: Number(r.confidence),
  createdAt: r.created_at.toISOString(),
  startSeconds: r.start_seconds ?? null,
});

const filled = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

const CUSTOM_FIELD = /^custom\.[a-z][a-z0-9_]{0,39}$/;

function assertTarget(recordTable: unknown, recordId: unknown, field: unknown, allowCustom = false): void {
  if (typeof recordTable !== "string" || !(RECORD_TABLES as readonly string[]).includes(recordTable)) {
    throw new Error("record table is not supported");
  }
  if (typeof recordId !== "string" || !UUID.test(recordId)) throw new Error("record id must be a uuid");
  if (!filled(field)) throw new Error("field is required");
  if (allowCustom && CUSTOM_FIELD.test(field)) return;
  if (!(RECORD_FIELDS[recordTable] ?? []).includes(field)) {
    throw new Error(`field ${field} is not allowed on ${recordTable}`);
  }
}

const FACT_PREFIX = "fact:";
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

export const isFactField = (field: unknown): field is string => {
  if (typeof field !== "string" || !field.startsWith(FACT_PREFIX)) return false;
  const predicate = field.slice(FACT_PREFIX.length);
  return predicate.length >= 1 && predicate.length <= 60 && predicate === predicate.trim() && predicate === predicate.toLowerCase() && !CONTROL.test(predicate);
};

function assertFactTarget(recordTable: unknown, recordId: unknown, field: unknown, allowCustom = false): void {
  if (!isFactField(field)) return assertTarget(recordTable, recordId, field, allowCustom);
  if (typeof recordTable !== "string" || !(RECORD_TABLES as readonly string[]).includes(recordTable)) {
    throw new Error("record table is not supported");
  }
  if (typeof recordId !== "string" || !UUID.test(recordId)) throw new Error("record id must be a uuid");
}

function assertEvidence(input: EvidenceInput, allowFact = false, allowCustom = false): void {
  if (allowFact) assertFactTarget(input.recordTable, input.recordId, input.field, allowCustom);
  else assertTarget(input.recordTable, input.recordId, input.field);
  if (!filled(input.quote)) throw new Error("evidence quote is required");
  if (!filled(input.model)) throw new Error("evidence model is required");
  if (!filled(input.task)) throw new Error("evidence task is required");
  if (!filled(input.sourceId)) throw new Error("evidence source id is required");
  if (typeof input.sourceType !== "string" || !SOURCE_TYPES.includes(input.sourceType)) {
    throw new Error("evidence source type is not supported");
  }
  const c = input.confidence;
  if (typeof c !== "number" || !Number.isFinite(c) || c < 0 || c > 1) {
    throw new Error("evidence confidence must be between 0 and 1");
  }
}

const encodeCursor = (at: string, id: string): string => Buffer.from(JSON.stringify([at, id])).toString("base64url");

function decodeCursor(cursor: unknown): { at: string; id: string } {
  const bad = new Error("cursor is malformed");
  if (typeof cursor !== "string" || cursor.length === 0 || cursor.length > 200) throw bad;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    throw bad;
  }
  if (!Array.isArray(parsed) || parsed.length !== 2) throw bad;
  const [at, id] = parsed as unknown[];
  if (typeof at !== "string" || typeof id !== "string" || !UUID.test(id) || Number.isNaN(Date.parse(at))) throw bad;
  return { at, id };
}

function assertEdit(workspaceId: string, input: PersonEditInput, actor: Actor): string {
  assertTarget(input.recordTable, input.recordId, input.field, true);
  if (!UUID.test(workspaceId)) throw new Error("workspace id must be a uuid");
  if (actor.kind !== "person" || !actor.id || !UUID.test(actor.id)) {
    throw new Error("a person edit needs a person actor");
  }
  return actor.id;
}

type Query = { recordTable: string; recordId: string; field: string };

type Queryable = Pick<pg.PoolClient, "query">;

async function insertEdit(client: Queryable, input: PersonEditInput, editor: string): Promise<void> {
  await client.query(
    `insert into person_edits (workspace_id, record_table, record_id, field, value, edited_by)
     values (nullif(current_setting('app.workspace_id', true), '')::uuid, $1, $2, $3, $4, $5)`,
    [input.recordTable, input.recordId, input.field, input.value, editor],
  );
}

async function readWinner(client: Queryable, query: Query): Promise<WinningValue | null> {
  const args = [query.recordTable, query.recordId, query.field];
  const edit = await client.query<{ value: string | null; edited_by: string | null; created_at: Date }>(
    `select value, edited_by, created_at from person_edits
     where record_table = $1 and record_id = $2 and field = $3
     order by created_at desc, id desc limit 1`,
    args,
  );
  const e = edit.rows[0];
  if (e) {
    return { value: e.value, source: "person" as const, createdAt: e.created_at.toISOString(), editedBy: e.edited_by };
  }
  const ai = await client.query<Row>(
    `select ${COLUMNS} from field_values
     where record_table = $1 and record_id = $2 and field = $3
     order by created_at desc, id desc limit 1`,
    args,
  );
  const a = ai.rows[0];
  if (!a) return null;
  const evidence = toView(a);
  return { value: evidence.value, source: "ai" as const, createdAt: evidence.createdAt, evidence };
}

async function insertEvidence(client: Queryable, input: EvidenceInput): Promise<EvidenceView> {
  const r = await client.query<Row>(
    `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence, start_seconds)
     values (nullif(current_setting('app.workspace_id', true), '')::uuid, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     returning ${COLUMNS}`,
    [
      input.recordTable,
      input.recordId,
      input.field,
      input.value,
      input.sourceType,
      input.sourceId,
      input.quote,
      input.model,
      input.task,
      input.confidence,
      input.startSeconds ?? null,
    ],
  );
  const row = r.rows[0];
  if (!row) throw new Error("evidence value was not stored");
  return toView(row);
}

// The same calls as the store, on a caller's transaction client already inside withWorkspace.
export const evidenceTx = (client: Queryable): EvidenceTx => ({
  recordPersonEdit: async (workspaceId, input, actor) => {
    const editor = assertEdit(workspaceId, input, actor);
    await insertEdit(client, input, editor);
  },
  getWinningValue: async (workspaceId, query) => {
    assertTarget(query.recordTable, query.recordId, query.field, true);
    if (!UUID.test(workspaceId)) throw new Error("workspace id must be a uuid");
    return readWinner(client, query);
  },
  insertValue: async (workspaceId, input) => {
    assertEvidence(input, true, true);
    if (!UUID.test(workspaceId)) throw new Error("workspace id must be a uuid");
    return insertEvidence(client, input);
  },
  findValue: async (workspaceId, query) => {
    assertFactTarget(query.recordTable, query.recordId, query.field);
    if (!isFactField(query.field)) throw new Error(`field ${String(query.field)} is not allowed on ${query.recordTable}`);
    if (!UUID.test(workspaceId)) throw new Error("workspace id must be a uuid");
    const r = await client.query<Row>(
      `select ${COLUMNS} from field_values
       where workspace_id = $1 and record_table = $2 and record_id = $3 and field = $4 and source_id = $5 and value = $6
         and ($7::text is null or source_type = $7)
       order by created_at, id limit 1`,
      [workspaceId, query.recordTable, query.recordId, query.field, query.sourceId, query.value, query.sourceType ?? null],
    );
    const row = r.rows[0];
    return row ? toView(row) : null;
  },
});

export const pgEvidenceStore = (pool: pg.Pool): EvidenceStore => ({
  recordValue: async (workspaceId, input, options = {}) => {
    assertEvidence(input);
    if (!UUID.test(workspaceId)) throw new Error("workspace id must be a uuid");
    const threshold = options.threshold ?? DEFAULT_CONFIDENCE_THRESHOLD;
    if (typeof threshold !== "number" || !Number.isFinite(threshold) || threshold < DEFAULT_CONFIDENCE_THRESHOLD || threshold > 1) {
      throw new Error("threshold must be between 0.75 and 1");
    }
    const actor = options.actor ?? SYSTEM;
    if (input.confidence >= threshold) {
      await withWorkspace(pool, workspaceId, (client) => insertEvidence(client, input), actor);
      return { outcome: "written" as const, duplicate: false };
    }
    const inserted = await withWorkspace(
      pool,
      workspaceId,
      async (client) => {
        const r = await client.query(
          `insert into review_items (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
           values (nullif(current_setting('app.workspace_id', true), '')::uuid, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           on conflict (workspace_id, record_table, record_id, field, source_type, source_id, task) do nothing
           returning id`,
          [
            input.recordTable,
            input.recordId,
            input.field,
            input.value,
            input.sourceType,
            input.sourceId,
            input.quote,
            input.model,
            input.task,
            input.confidence,
          ],
        );
        return r.rows.length > 0;
      },
      actor,
    );
    return { outcome: "queued" as const, duplicate: !inserted };
  },
  listReviewItems: async (workspaceId, page) => {
    if (!UUID.test(workspaceId)) throw new Error("workspace id must be a uuid");
    const limit = page.limit ?? 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("limit must be between 1 and 100");
    const after = page.cursor === undefined ? null : decodeCursor(page.cursor);
    return withWorkspace(pool, workspaceId, async (client) => {
      const args: unknown[] = [limit + 1];
      let where = "";
      if (after) {
        args.push(after.at, after.id);
        where = "where (created_at, id) < ($2::timestamptz, $3::uuid)";
      }
      const r = await client.query<Row & { created_raw: string; confidence: number }>(
        `select id, record_table, record_id, field, value, source_type, source_id, quote, model, task,
                confidence::float8 as confidence, created_at, created_at::text as created_raw
         from review_items ${where}
         order by created_at desc, id desc limit $1`,
        args,
      );
      const rows = r.rows.slice(0, limit);
      const last = rows[rows.length - 1];
      const more = r.rows.length > limit && last !== undefined;
      return {
        items: rows.map((row): ReviewItemView => toView(row)),
        nextCursor: more ? encodeCursor(last.created_raw, last.id) : null,
      };
    });
  },
  recordPersonEdit: async (workspaceId, input, actor) => {
    const editor = assertEdit(workspaceId, input, actor);
    await withWorkspace(pool, workspaceId, (client) => insertEdit(client, input, editor), actor);
  },
  getWinningValue: async (workspaceId, query) => {
    assertTarget(query.recordTable, query.recordId, query.field, true);
    if (!UUID.test(workspaceId)) throw new Error("workspace id must be a uuid");
    return withWorkspace(pool, workspaceId, (client) => readWinner(client, query));
  },
  insertValue: async (workspaceId, input, actor = SYSTEM) => {
    assertEvidence(input, true);
    return withWorkspace(pool, workspaceId, (client) => insertEvidence(client, input), actor);
  },
  listValues: async (workspaceId, query) => {
    assertTarget(query.recordTable, query.recordId, query.field);
    return withWorkspace(pool, workspaceId, async (client) => {
      const r = await client.query<Row>(
        `select ${COLUMNS} from field_values
         where record_table = $1 and record_id = $2 and field = $3
         order by created_at desc, id desc`,
        [query.recordTable, query.recordId, query.field],
      );
      return r.rows.map(toView);
    });
  },
});
