import type pg from "pg";
import { searchReleasedMail } from "../capture";
import { searchFacts } from "../memory";
import { searchRecords } from "../records";

export type HitKind = "contact" | "company" | "deal" | "note" | "fact" | "mail";
export type Hit = { kind: HitKind; id: string; title: string; text: string; rank: number };

const STOP = new Set(
  "what when where which who whom why how the and for are was were has have had does did can could would should will this that these those with from about into any all our your their its there here".split(" "),
);
const PER_SEARCH = 8;
const TOTAL = 12;
const MAX_WORDS = 12;

// only [a-z0-9] survives, so the question cannot inject tsquery syntax; words are OR-ed
export function buildQuery(question: string): string | null {
  const words = question
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOP.has(w));
  const unique = [...new Set(words)].slice(0, MAX_WORDS);
  return unique.length > 0 ? unique.join(" | ") : null;
}

export async function retrieve(client: Pick<pg.PoolClient, "query">, question: string): Promise<Hit[]> {
  const query = buildQuery(question);
  if (!query) return [];
  // one client runs one query at a time
  const records = await searchRecords(client, query, PER_SEARCH);
  const facts = await searchFacts(client, query, PER_SEARCH);
  const mail = await searchReleasedMail(client, query, PER_SEARCH);
  return [...records, ...facts, ...mail]
    .map((h): Hit => ({ kind: h.kind, id: h.id, title: h.title ?? "", text: h.text ?? "", rank: Number(h.rank) }))
    .filter((h) => h.title !== "" || h.text !== "")
    .sort((a, b) => b.rank - a.rank || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id))
    .slice(0, TOTAL);
}
