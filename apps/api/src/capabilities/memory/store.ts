import type { Actor } from "@mycrm/shared";
import type pg from "pg";
import { withWorkspace } from "../workspaces";
import { moveContactFactsInTx } from "./move";

export type FactInput = {
  subjectType: string;
  subjectId: string;
  predicate: string;
  object: string;
  source: "person" | "ai";
  evidenceId?: string | null;
  validFrom?: Date | string;
};

export type FactView = {
  id: string;
  subjectType: string;
  subjectId: string;
  predicate: string;
  object: string;
  validFrom: string;
  validTo: string | null;
  recordedAt: string;
  retiredAt: string | null;
  source: "person" | "ai";
  evidenceId: string | null;
};

export type AssertOutcome = "created" | "retired_previous" | "unchanged" | "kept_person" | "skipped_retired";

export type MemoryStore = {
  assertFact(workspaceId: string, input: FactInput, actor: Actor): Promise<{ outcome: AssertOutcome; fact: FactView }>;
  listFactsAsOf(
    workspaceId: string,
    query: { subjectType: string; subjectId: string; asOf: Date | string },
  ): Promise<FactView[]>;
  correctFact(workspaceId: string, factId: string, object: string, actor: Actor): Promise<{ outcome: AssertOutcome; fact: FactView }>;
  retireFact(workspaceId: string, factId: string, actor: Actor): Promise<FactView>;
};

export type MemoryErrorCode =
  | "fact_not_found"
  | "fact_not_active"
  | "subject_not_found"
  | "invalid_fact"
  | "evidence_required"
  | "valid_from_before_current"
  | "invalid_as_of"
  | "invalid_cursor"
  | "conflict"
  | "memory_unavailable";

export class MemoryError extends Error {
  constructor(readonly code: MemoryErrorCode) {
    super(code);
    this.name = "MemoryError";
  }
}

const SUBJECT_TABLES: Record<string, string> = {
  contacts: "contacts",
  companies: "companies",
  deals: "deals",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FUTURE_TOLERANCE_MS = 60_000;
const LIST_LIMIT = 200;

type FactRow = {
  id: string;
  subject_type: string;
  subject_id: string;
  predicate: string;
  object: string;
  valid_from: Date;
  valid_to: Date | null;
  recorded_at: Date;
  retired_at: Date | null;
  source: "person" | "ai";
  evidence_id: string | null;
};

const COLUMNS =
  "id, subject_type, subject_id, predicate, object, valid_from, valid_to, recorded_at, retired_at, source, evidence_id";

const toView = (r: FactRow): FactView => ({
  id: r.id,
  subjectType: r.subject_type,
  subjectId: r.subject_id,
  predicate: r.predicate,
  object: r.object,
  validFrom: r.valid_from.toISOString(),
  validTo: r.valid_to ? r.valid_to.toISOString() : null,
  recordedAt: r.recorded_at.toISOString(),
  retiredAt: r.retired_at ? r.retired_at.toISOString() : null,
  source: r.source,
  evidenceId: r.evidence_id,
});

const parseDate = (value: Date | string | undefined): Date | null => {
  if (value === undefined) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

// database failures never carry the fact's object: only a code leaves the store
const wrap = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof MemoryError) throw err;
    if ((err as { code?: string }).code === "23505") throw new MemoryError("conflict");
    throw new MemoryError("memory_unavailable");
  }
};

/** True when a person retired this exact fact at or after `since` (a person's action wins a tie). */
export async function personRetiredSince(
  client: pg.PoolClient,
  workspaceId: string,
  subjectType: string,
  subjectId: string,
  predicate: string,
  object: string,
  since: Date,
): Promise<boolean> {
  const res = await client.query(
    `select 1 from facts
     where workspace_id = $1 and subject_type = $2 and subject_id = $3 and predicate = $4 and object = $5
       and retired_by = 'person' and retired_at >= $6 limit 1`,
    [workspaceId, subjectType, subjectId, predicate, object, since],
  );
  return (res.rowCount ?? 0) > 0;
}

async function assertInTx(
  client: pg.PoolClient,
  workspaceId: string,
  input: FactInput,
  actor: Actor,
): Promise<{ outcome: AssertOutcome; fact: FactView }> {
  if (!actor) throw new MemoryError("memory_unavailable");
  const table = SUBJECT_TABLES[input.subjectType];
  const predicate = typeof input.predicate === "string" ? input.predicate.trim().toLowerCase() : "";
  const object = typeof input.object === "string" ? input.object.trim() : "";
  if (!table || !UUID.test(input.subjectId) || !predicate || !object) throw new MemoryError("invalid_fact");
  if (input.source !== "person" && input.source !== "ai") throw new MemoryError("invalid_fact");
  const requested = parseDate(input.validFrom);
  if (input.validFrom !== undefined && !requested) throw new MemoryError("invalid_fact");
  if (requested && requested.getTime() > Date.now() + FUTURE_TOLERANCE_MS) throw new MemoryError("invalid_fact");
  const evidenceId = input.evidenceId ?? null;
  if (evidenceId !== null && !UUID.test(evidenceId)) throw new MemoryError("evidence_required");

  await client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
    `${workspaceId}:${input.subjectType}:${input.subjectId}:${predicate}`,
  ]);

  // table comes from the allowlist above; for share blocks a concurrent delete of the record
  const subject = await client.query(`select 1 from ${table} where id = $1 and workspace_id = $2 for share`, [
    input.subjectId,
    workspaceId,
  ]);
  if (subject.rowCount === 0) throw new MemoryError("subject_not_found");

  if (input.source === "ai") {
    if (evidenceId === null) throw new MemoryError("evidence_required");
    // the subject lock above keeps the evidence alive: it is only deleted with its record
    const ev = await client.query(
      "select 1 from field_values where id = $1 and workspace_id = $2 and record_table = $3 and record_id = $4",
      [evidenceId, workspaceId, input.subjectType, input.subjectId],
    );
    if (ev.rowCount === 0) throw new MemoryError("evidence_required");
  }

  const active = (
    await client.query<FactRow>(
      `select ${COLUMNS} from facts
       where workspace_id = $1 and subject_type = $2 and subject_id = $3 and predicate = $4 and retired_at is null`,
      [workspaceId, input.subjectType, input.subjectId, predicate],
    )
  ).rows[0];

  let retire = false;
  if (active) {
    if (active.object === object) return { outcome: "unchanged", fact: toView(active) };
    if (active.source === "person" && input.source === "ai") return { outcome: "kept_person", fact: toView(active) };
    retire = true;
  }

  if (input.source === "ai") {
    let evidenceTime = requested;
    if (!evidenceTime) {
      const ev = await client.query<{ created_at: Date }>("select created_at from field_values where id = $1 and workspace_id = $2", [
        evidenceId,
        workspaceId,
      ]);
      evidenceTime = ev.rows[0]?.created_at ?? new Date();
    }
    if (await personRetiredSince(client, workspaceId, input.subjectType, input.subjectId, predicate, object, evidenceTime)) {
      const blocked = (
        await client.query<FactRow>(
          `select ${COLUMNS} from facts
           where workspace_id = $1 and subject_type = $2 and subject_id = $3 and predicate = $4 and object = $5
             and retired_by = 'person' order by retired_at desc limit 1`,
          [workspaceId, input.subjectType, input.subjectId, predicate, object],
        )
      ).rows[0];
      if (!blocked) throw new MemoryError("memory_unavailable");
      return { outcome: "skipped_retired", fact: toView(blocked) };
    }
  }

  const validFrom =
    requested ?? (await client.query<{ t: Date }>("select clock_timestamp() as t")).rows[0]?.t ?? new Date();
  if (active && validFrom.getTime() < active.valid_from.getTime()) throw new MemoryError("valid_from_before_current");

  if (active) {
    await client.query(
      "update facts set valid_to = $2, retired_at = now(), retired_by = $3 where id = $1 and retired_at is null",
      [active.id, validFrom, input.source],
    );
  }
  const inserted = await client.query<FactRow>(
    `insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, source, evidence_id, actor_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning ${COLUMNS}`,
    [
      workspaceId,
      input.subjectType,
      input.subjectId,
      predicate,
      object,
      validFrom,
      input.source,
      input.source === "ai" ? evidenceId : null,
      actor.id,
    ],
  );
  const row = inserted.rows[0];
  if (!row) throw new MemoryError("memory_unavailable");
  return { outcome: retire ? "retired_previous" : "created", fact: toView(row) };
}

const readFact = async (client: pg.PoolClient, workspaceId: string, factId: string): Promise<FactRow | undefined> =>
  (await client.query<FactRow>(`select ${COLUMNS} from facts where id = $1 and workspace_id = $2`, [factId, workspaceId]))
    .rows[0];

// finds the fact, takes the subject+predicate lock, then re-reads the same row by id: it never re-targets another fact
async function lockActiveFact(client: pg.PoolClient, workspaceId: string, factId: string): Promise<FactRow> {
  if (!UUID.test(factId)) throw new MemoryError("fact_not_found");
  const first = await readFact(client, workspaceId, factId);
  if (!first) throw new MemoryError("fact_not_found");
  if (first.retired_at) throw new MemoryError("fact_not_active");
  await client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
    `${workspaceId}:${first.subject_type}:${first.subject_id}:${first.predicate}`,
  ]);
  const table = SUBJECT_TABLES[first.subject_type];
  if (!table) throw new MemoryError("subject_not_found");
  const subject = await client.query(`select 1 from ${table} where id = $1 and workspace_id = $2 for share`, [
    first.subject_id,
    workspaceId,
  ]);
  if (subject.rowCount === 0) throw new MemoryError("subject_not_found");
  const again = await readFact(client, workspaceId, factId);
  if (!again) throw new MemoryError("fact_not_found");
  if (again.retired_at) throw new MemoryError("fact_not_active");
  return again;
}

async function correctInTx(
  client: pg.PoolClient,
  workspaceId: string,
  factId: string,
  rawObject: string,
  actor: Actor,
): Promise<{ outcome: AssertOutcome; fact: FactView }> {
  if (!actor) throw new MemoryError("memory_unavailable");
  const object = typeof rawObject === "string" ? rawObject.trim() : "";
  if (!object) throw new MemoryError("invalid_fact");
  const active = await lockActiveFact(client, workspaceId, factId);
  if (active.object === object) return { outcome: "unchanged", fact: toView(active) };
  const retired = await client.query<{ valid_to: Date }>(
    `update facts set valid_to = greatest(clock_timestamp(), valid_from), retired_at = now(), retired_by = 'person'
     where id = $1 and retired_at is null returning valid_to`,
    [active.id],
  );
  const validFrom = retired.rows[0]?.valid_to;
  if (!validFrom) throw new MemoryError("fact_not_active");
  const inserted = await client.query<FactRow>(
    `insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, source, evidence_id, actor_id)
     values ($1, $2, $3, $4, $5, $6, 'person', null, $7) returning ${COLUMNS}`,
    [workspaceId, active.subject_type, active.subject_id, active.predicate, object, validFrom, actor.id],
  );
  const row = inserted.rows[0];
  if (!row) throw new MemoryError("memory_unavailable");
  return { outcome: "retired_previous", fact: toView(row) };
}

async function retireInTx(client: pg.PoolClient, workspaceId: string, factId: string, actor: Actor): Promise<FactView> {
  if (!actor) throw new MemoryError("memory_unavailable");
  const active = await lockActiveFact(client, workspaceId, factId);
  const res = await client.query<FactRow>(
    `update facts set valid_to = greatest(clock_timestamp(), valid_from), retired_at = now(), retired_by = 'person'
     where id = $1 and retired_at is null returning ${COLUMNS}`,
    [active.id],
  );
  const row = res.rows[0];
  if (!row) throw new MemoryError("fact_not_active");
  return toView(row);
}

async function listInTx(
  client: pg.PoolClient,
  workspaceId: string,
  query: { subjectType: string; subjectId: string; asOf: Date | string },
): Promise<FactView[]> {
  const asOf = parseDate(query.asOf);
  if (!asOf) throw new MemoryError("invalid_as_of");
  if (!SUBJECT_TABLES[query.subjectType] || !UUID.test(query.subjectId)) throw new MemoryError("invalid_fact");
  const res = await client.query<FactRow>(
    `select ${COLUMNS} from facts
     where workspace_id = $1 and subject_type = $2 and subject_id = $3
       and valid_from <= $4 and (valid_to is null or valid_to > $4)
     order by valid_from, id limit ${LIST_LIMIT}`,
    [workspaceId, query.subjectType, query.subjectId, asOf],
  );
  return res.rows.map(toView);
}

export type MemoryTxStore = MemoryStore & {
  moveContactFacts(fromId: string, toId: string): Promise<{ moved: number; retired: number }>;
};

// for callers that already hold a workspace transaction (tenant and actor set); the caller owns commit and rollback
export const memoryTx = (client: pg.PoolClient): MemoryTxStore => ({
  assertFact: (workspaceId, input, actor) => wrap(() => assertInTx(client, workspaceId, input, actor)),
  listFactsAsOf: (workspaceId, query) => wrap(() => listInTx(client, workspaceId, query)),
  moveContactFacts: (fromId, toId) => wrap(() => moveContactFactsInTx(client, fromId, toId)),
  correctFact: (workspaceId, factId, object, actor) => wrap(() => correctInTx(client, workspaceId, factId, object, actor)),
  retireFact: (workspaceId, factId, actor) => wrap(() => retireInTx(client, workspaceId, factId, actor)),
});

export const pgMemoryStore = (pool: pg.Pool): MemoryStore => ({
  assertFact: (workspaceId, input, actor) =>
    wrap(() => withWorkspace(pool, workspaceId, (client) => assertInTx(client, workspaceId, input, actor), actor)),
  listFactsAsOf: (workspaceId, query) =>
    wrap(() => withWorkspace(pool, workspaceId, (client) => listInTx(client, workspaceId, query))),
  correctFact: (workspaceId, factId, object, actor) =>
    wrap(() => withWorkspace(pool, workspaceId, (client) => correctInTx(client, workspaceId, factId, object, actor), actor)),
  retireFact: (workspaceId, factId, actor) =>
    wrap(() => withWorkspace(pool, workspaceId, (client) => retireInTx(client, workspaceId, factId, actor), actor)),
});
