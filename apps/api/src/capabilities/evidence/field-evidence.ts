import type pg from "pg";

export type FieldEvidence = {
  value: string | null;
  source: string;
  sourceId: string;
  quote: string | null;
  quoteRemoved: boolean;
  model: string;
  confidence: number;
  startSeconds: number | null;
  at: string;
};

type Row = {
  field: string;
  value: string | null;
  source_type: string;
  source_id: string;
  quote: string | null;
  model: string;
  confidence: string;
  start_seconds: number | null;
  created_at: Date;
};

/** The newest evidence per field for one record, on the caller's client; a field without evidence is null. */
export async function listFieldEvidence(
  client: Pick<pg.PoolClient, "query">,
  recordTable: string,
  recordId: string,
  fields: readonly string[],
): Promise<Record<string, FieldEvidence | null>> {
  const { rows } = await client.query<Row>(
    `select distinct on (field) field, value, source_type, source_id, quote, model, confidence, start_seconds, created_at
       from field_values
      where record_table = $1 and record_id = $2 and field = any($3::text[])
      order by field, created_at desc, id desc`,
    [recordTable, recordId, [...fields]],
  );
  const out: Record<string, FieldEvidence | null> = Object.fromEntries(fields.map((f) => [f, null]));
  for (const r of rows) {
    out[r.field] = {
      value: r.value,
      source: r.source_type,
      sourceId: r.source_id,
      quote: r.quote,
      quoteRemoved: r.quote === null,
      model: r.model,
      confidence: Number(r.confidence),
      startSeconds: r.start_seconds,
      at: r.created_at.toISOString(),
    };
  }
  return out;
}
