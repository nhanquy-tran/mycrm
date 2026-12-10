import type pg from "pg";
import { removeProposalQuotes } from "./remove-quotes";

export async function removeProposalPayloads(client: pg.PoolClient, keys: readonly string[]): Promise<number> {
  if (keys.length === 0) return 0;
  const r = await client.query<{ n: number }>("select public.decisions_remove_proposal_payloads($1::text[]) as n", [keys]);
  return r.rows[0]?.n ?? 0;
}

export async function removeProposalSourceText(client: pg.PoolClient, keys: readonly string[]): Promise<number> {
  const quotes = await removeProposalQuotes(client, keys);
  const payloads = await removeProposalPayloads(client, keys);
  return quotes + payloads;
}
