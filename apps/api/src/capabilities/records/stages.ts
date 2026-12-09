import type { Hono } from "hono";
import type pg from "pg";
import type { PipelineStageView } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { asObject, encodeCursor, decodeCursor, invalid, iso, mountResource, readFields, UUID, type Field, type Row } from "./helpers";

const FIELDS: Field[] = [
  { column: "name", keys: ["name"], required: true, kind: "text" },
  { column: "position", keys: ["position"], notNull: true, kind: "int" },
];

// Cursor `<position>|<name>|<id>`: a name may contain `|`, so split on the first and the last.
const decode = (raw: string): (string | number)[] => {
  const text = decodeCursor(raw);
  const first = text.indexOf("|");
  const last = text.lastIndexOf("|");
  if (first < 0 || last <= first) throw invalid("invalid_cursor");
  const position = text.slice(0, first);
  const id = text.slice(last + 1);
  if (!/^-?\d{1,10}$/.test(position) || Math.abs(Number(position)) > 2147483647 || !UUID.test(id)) throw invalid("invalid_cursor");
  return [Number(position), text.slice(first + 1, last), id];
};

export type ApplyStagesResult = { ok: true; stages: PipelineStageView[] } | { ok: false; reason: "stages_exist" };

// First-setup only, in the caller's workspace transaction; the advisory lock serialises concurrent applies.
export async function applyPipelineStages(client: pg.PoolClient, names: string[]): Promise<ApplyStagesResult> {
  await client.query("select pg_advisory_xact_lock(hashtext('pipeline-stages:' || current_setting('app.workspace_id', true)))");
  const existing = await client.query("select exists (select 1 from pipeline_stages) as found");
  if (existing.rows[0]?.found) return { ok: false, reason: "stages_exist" };
  const inserted = await client.query(
    `insert into pipeline_stages (workspace_id, name, position)
     select nullif(current_setting('app.workspace_id', true), '')::uuid, n.name, n.ord - 1
     from unnest($1::text[]) with ordinality as n(name, ord)
     returning id, name, position, created_at, updated_at`,
    [names],
  );
  const rows = (inserted.rows as Row[]).sort((a, b) => Number(a.position) - Number(b.position));
  return {
    ok: true,
    stages: rows.map((r) => ({
      id: r.id,
      name: String(r.name),
      position: Number(r.position),
      createdAt: iso(r.created_at),
      updatedAt: iso(r.updated_at),
    })),
  };
}

export function mountStages(app: Hono<AppEnv>, pool: pg.Pool): void {
  mountResource<PipelineStageView>(app, pool, {
    path: "pipeline-stages",
    table: "pipeline_stages",
    listKey: "stages",
    columns: "id, name, position, created_at, updated_at",
    view: (r: Row) => ({
      id: r.id,
      name: String(r.name),
      position: Number(r.position),
      createdAt: iso(r.created_at),
      updatedAt: iso(r.updated_at),
    }),
    parse: (body, partial) => readFields(asObject(body), FIELDS, partial),
    order: {
      orderBy: "position, name, id",
      after: (i) => `(position, name, id) > ($${i}::integer, $${i + 1}::text, $${i + 2}::uuid)`,
      encode: (r) => encodeCursor(`${String(r.position)}|${String(r.name)}|${r.id}`),
      decode,
    },
  });
}
