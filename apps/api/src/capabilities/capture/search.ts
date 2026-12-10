import type pg from "pg";

export type MailSearchHit = { kind: "mail"; id: string; title: string; text: string; rank: number };

export const ADDRESS = `lower(trim(coalesce(substring(i.sender from '<([^<>]+)>\\s*$'), i.sender)))`;
export const DOMAIN = `split_part(${ADDRESS}, '@', 2)`;

// true when the exclusion rule `e` (kind, value) matches the sender of capture_items `i`; label rules match nothing
export const EXCLUSION_MATCH = `(
  (e.kind = 'address' and lower(trim(e.value)) = ${ADDRESS})
  or (e.kind = 'domain'
      and (${DOMAIN} = lower(trim(e.value))
           or right(${DOMAIN}, length(trim(e.value)) + 1) = '.' || lower(trim(e.value))))
)`;
const DOC = `to_tsvector('simple', coalesce(i.subject, '') || ' ' || coalesce(i.snippet, ''))`;

// released mail only, and never from a sender matched by an address or domain exclusion rule (label rules cannot be matched)
export async function searchReleasedMail(client: Pick<pg.PoolClient, "query">, query: string, limit: number): Promise<MailSearchHit[]> {
  const { rows } = await client.query<MailSearchHit>(
    `select 'mail' as kind, i.id::text as id, coalesce(i.subject, '') as title,
            btrim(coalesce(i.subject, '') || ' ' || coalesce(i.snippet, '')) as text,
            ts_rank(${DOC}, to_tsquery('simple', $1))::float8 as rank
       from capture_items i
      where i.status = 'released'
        and ${DOC} @@ to_tsquery('simple', $1)
        and not exists (select 1 from capture_exclusions e where ${EXCLUSION_MATCH})
      order by rank desc, i.id
      limit $2`,
    [query, limit],
  );
  return rows;
}
