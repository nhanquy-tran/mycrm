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
