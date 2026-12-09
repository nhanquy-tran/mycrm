import type pg from "pg";

export type SearchHit = {
  kind: "contact" | "company" | "deal" | "note";
  id: string;
  title: string;
  text: string;
  rank: number;
};

const CONTACT_DOC = `to_tsvector('simple', c.first_name || ' ' || coalesce(c.last_name, '') || ' ' || coalesce(c.email, ''))`;

// `query` is a tsquery of OR-ed lowercase words built by the caller; contact hits carry the name only (no email)
export async function searchRecords(client: Pick<pg.PoolClient, "query">, query: string, limit: number): Promise<SearchHit[]> {
  const { rows } = await client.query<SearchHit>(
    `with q as (select to_tsquery('simple', $1) as q),
     hits as (
       select 'contact' as kind, c.id::text as id, btrim(c.first_name || ' ' || coalesce(c.last_name, '')) as title,
              btrim(c.first_name || ' ' || coalesce(c.last_name, '')) as text,
              ts_rank(${CONTACT_DOC}, q.q)::float8 as rank, ${CONTACT_DOC} @@ q.q as hit
         from contacts c, q
       union all
       select 'company', c.id::text, c.name, c.name,
              ts_rank(to_tsvector('simple', c.name), q.q)::float8, to_tsvector('simple', c.name) @@ q.q
         from companies c, q
       union all
       select 'deal', d.id::text, d.name, d.name,
              ts_rank(to_tsvector('simple', d.name), q.q)::float8, to_tsvector('simple', d.name) @@ q.q
         from deals d, q
       union all
       select 'note', n.id::text, left(n.body, 60), n.body,
              ts_rank(to_tsvector('simple', n.body), q.q)::float8, to_tsvector('simple', n.body) @@ q.q
         from notes n, q
     )
     select kind, id, title, text, rank from hits where hit order by rank desc, id limit $2`,
    [query, limit],
  );
  return rows;
}
