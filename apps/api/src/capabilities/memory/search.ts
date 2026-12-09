import type pg from "pg";

export type FactSearchHit = { kind: "fact"; id: string; title: string; text: string; rank: number };

// active facts only: a retired or contradicted fact is never searched or cited
export async function searchFacts(client: Pick<pg.PoolClient, "query">, query: string, limit: number): Promise<FactSearchHit[]> {
  const { rows } = await client.query<FactSearchHit>(
    `select 'fact' as kind, id::text as id, predicate as title, predicate || ' ' || object as text,
            ts_rank(to_tsvector('simple', predicate || ' ' || object), to_tsquery('simple', $1))::float8 as rank
       from facts
      where retired_at is null
        and to_tsvector('simple', predicate || ' ' || object) @@ to_tsquery('simple', $1)
      order by rank desc, id
      limit $2`,
    [query, limit],
  );
  return rows;
}
