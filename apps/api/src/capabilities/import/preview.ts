import type pg from "pg";
import { admit } from "../decisions";
import { matchExisting } from "../entity-resolution";
import { withWorkspace } from "../workspaces";
import { parseCsv } from "./csv";
import { buildMapping, type ImportObject } from "./mapping";
import { mapRows } from "./rows";
import { detectTemplate, hubspotTemplate, pipedriveTemplate } from "./templates";

export type PreviewCounts = { rows: number; create: number; update: number; error: number };
export type BatchPreview = {
  id: string;
  object: ImportObject;
  status: string;
  expires_at: string;
  counts: PreviewCounts;
  preview: {
    create: { row: number; fields: Record<string, string> }[];
    update: { row: number; record_id: string; fields: Record<string, string> }[];
    error: { row: number; code: string }[];
  };
};

export type PreviewInput = {
  workspaceId: string;
  userId: string;
  object: ImportObject;
  csv: string;
  template?: "pipedrive" | "hubspot";
  overrides?: Record<string, string>;
};

export class ImportRefusal extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 413,
    readonly code: string,
  ) {
    super(code);
  }
}

const PREVIEW_LIMIT = 50;
const INSERT_CHUNK = 1000;

type PlannedRow = { row: number; action: "create" | "update" | "error"; matched: string | null; data: Record<string, string> | null; code: string | null };

const dedupeKey = (object: ImportObject, fields: Record<string, string>): string | null => {
  const norm = (v: string | undefined) => v?.trim().toLowerCase() || null;
  if (object === "contacts") return norm(fields.email);
  if (object === "companies") return norm(fields.domain);
  const name = norm(fields.name);
  return name === null ? null : `${name}\u0000${norm(fields.company_name) ?? ""}`;
};

const flatten = (fields: Record<string, string>, custom: Record<string, string>): Record<string, string> => {
  const data = { ...fields };
  for (const [k, v] of Object.entries(custom)) data[`custom.${k}`] = v;
  return data;
};

export async function readPreview(client: pg.PoolClient, id: string, enforceExpiry: boolean): Promise<BatchPreview> {
  const found = await client.query<{
    id: string;
    object: ImportObject;
    status: string;
    expires_at: Date;
    row_count: number;
    create_count: number;
    update_count: number;
    error_count: number;
    expired: boolean;
  }>(
    `select id, object, status, expires_at, row_count, create_count, update_count, error_count, expires_at <= now() as expired
       from import_batches where id = $1`,
    [id],
  );
  const batch = found.rows[0];
  if (!batch) throw new ImportRefusal(404, "not_found");
  if (enforceExpiry && batch.expired) throw new ImportRefusal(404, "expired");

  const list = (action: string) =>
    client.query<{ row_number: number; matched_record_id: string | null; data: Record<string, string> | null; error_code: string | null }>(
      "select row_number, matched_record_id, data, error_code from import_rows where batch_id = $1 and action = $2 order by row_number limit $3",
      [id, action, PREVIEW_LIMIT],
    );
  const [create, update, error] = [await list("create"), await list("update"), await list("error")];
  return {
    id: batch.id,
    object: batch.object,
    status: batch.status,
    expires_at: batch.expires_at.toISOString(),
    counts: { rows: batch.row_count, create: batch.create_count, update: batch.update_count, error: batch.error_count },
    preview: {
      create: create.rows.map((r) => ({ row: r.row_number, fields: r.data ?? {} })),
      update: update.rows.map((r) => ({ row: r.row_number, record_id: String(r.matched_record_id), fields: r.data ?? {} })),
      error: error.rows.map((r) => ({ row: r.row_number, code: String(r.error_code) })),
    },
  };
}

export async function previewImport(pool: pg.Pool, input: PreviewInput): Promise<BatchPreview> {
  return withWorkspace(
    pool,
    input.workspaceId,
    async (client) => {
      const admission = await admit(client, { workspaceId: input.workspaceId, actor: { kind: "person", id: input.userId }, actionClass: "internal_write" });
      if (admission.decision !== "run") throw new ImportRefusal(403, "not_admitted");

      const csv = parseCsv(input.csv);
      if (!csv.ok) throw new ImportRefusal(csv.code === "too_large" ? 413 : 400, csv.code);
      const template = input.template
        ? input.template === "hubspot"
          ? hubspotTemplate(input.object)
          : pipedriveTemplate(input.object)
        : detectTemplate(csv.header);
      const built = buildMapping(csv.header, {
        object: input.object,
        ...(template ? { template } : {}),
        ...(input.overrides ? { overrides: Object.fromEntries(Object.entries(input.overrides).map(([k, v]) => [Number(k), v])) } : {}),
      });
      if (!built.ok) throw new ImportRefusal(400, "invalid_mapping");

      const { records, errors } = mapRows(built.mapping, csv.rows, csv.header.length);
      const matches = await matchExisting(
        client,
        input.object,
        records.map((r) => ({ row: r.row, fields: r.fields })),
      );

      const planned: PlannedRow[] = errors.map((e) => ({ row: e.row, action: "error", matched: null, data: null, code: e.code }));
      const seen = new Set<string>();
      for (const r of records) {
        const k = dedupeKey(input.object, r.fields);
        if (k !== null && seen.has(k)) {
          planned.push({ row: r.row, action: "error", matched: null, data: null, code: "duplicate_in_file" });
          continue;
        }
        if (k !== null) seen.add(k);
        const matched = matches.get(r.row) ?? null;
        planned.push({ row: r.row, action: matched ? "update" : "create", matched, data: flatten(r.fields, r.custom), code: null });
      }
      planned.sort((a, b) => a.row - b.row);

      const count = (action: string) => planned.filter((p) => p.action === action).length;
      const inserted = await client.query<{ id: string }>(
        `insert into import_batches (workspace_id, object, status, mapping, row_count, create_count, update_count, error_count, created_by, created_at, expires_at)
         values ($1, $2, 'previewed', $3::jsonb, $4, $5, $6, $7, $8, now(), now() + interval '24 hours') returning id`,
        [input.workspaceId, input.object, JSON.stringify(built.mapping), planned.length, count("create"), count("update"), count("error"), input.userId],
      );
      const id = String(inserted.rows[0]?.id);

      for (let i = 0; i < planned.length; i += INSERT_CHUNK) {
        const chunk = planned.slice(i, i + INSERT_CHUNK);
        await client.query(
          `insert into import_rows (workspace_id, batch_id, row_number, action, matched_record_id, data, error_code)
           select $1, $2, t.n, t.a, t.m, t.d::jsonb, t.c
             from unnest($3::int[], $4::text[], $5::uuid[], $6::text[], $7::text[]) as t(n, a, m, d, c)`,
          [
            input.workspaceId,
            id,
            chunk.map((p) => p.row),
            chunk.map((p) => p.action),
            chunk.map((p) => p.matched),
            chunk.map((p) => (p.data ? JSON.stringify(p.data) : null)),
            chunk.map((p) => p.code),
          ],
        );
      }
      return readPreview(client, id, false);
    },
    { kind: "person", id: input.userId },
  );
}
