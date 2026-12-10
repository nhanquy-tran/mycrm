import type { Actor } from "@mycrm/shared";
import type pg from "pg";
import { registerHandler, StaleProposalError, type StoredProposal } from "../decisions";
import { codePointSlice } from "./extract-transcript";
import { normalizeFact, writeFacts } from "./facts-write";
import { MAX_FACTS, MAX_TRANSCRIPT_FACTS, type ExtractedFact } from "./tasks";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type FactsPayload = { contactId: string; validFrom: Date; model: string; facts: ExtractedFact[] };

function parsePayload(payload: Record<string, unknown>): FactsPayload {
  const bad = () => new Error("malformed fact proposal");
  const { contactId, validFrom, model, facts } = payload;
  if (typeof contactId !== "string" || !UUID.test(contactId)) throw bad();
  if (typeof validFrom !== "string") throw bad();
  const at = new Date(validFrom);
  if (Number.isNaN(at.getTime())) throw bad();
  if (typeof model !== "string" || model.trim() === "") throw bad();
  if (!Array.isArray(facts) || facts.length < 1 || facts.length > MAX_FACTS) throw bad();
  const clean: ExtractedFact[] = [];
  for (const f of facts as ExtractedFact[]) {
    const n = normalizeFact(f);
    if (!n) throw bad();
    clean.push(n);
  }
  return { contactId, validFrom: at, model, facts: clean };
}

async function currentActor(client: pg.PoolClient): Promise<Actor> {
  const r = await client.query<{ kind: string; id: string }>(
    "select current_setting('app.actor_kind', true) as kind, current_setting('app.actor_id', true) as id",
  );
  const row = r.rows[0];
  if ((row?.kind === "person" || row?.kind === "agent") && UUID.test(row.id)) return { kind: row.kind, id: row.id };
  return { kind: "system", id: null };
}

type TranscriptFact = ExtractedFact & { contactId: string; position: number; startSeconds: number; quoteStart: number; quoteLength: number };
type TranscriptPayload = { transcriptId: string; validFrom: Date; model: string; facts: TranscriptFact[] };

const isCount = (n: unknown, max = Number.MAX_SAFE_INTEGER): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= max;

function parseTranscriptPayload(payload: Record<string, unknown>): TranscriptPayload {
  const bad = () => new Error("malformed transcript fact proposal");
  const { transcriptId, validFrom, model, facts } = payload;
  if (typeof transcriptId !== "string" || !UUID.test(transcriptId)) throw bad();
  if (typeof validFrom !== "string" || Number.isNaN(new Date(validFrom).getTime())) throw bad();
  if (typeof model !== "string" || model.trim() === "") throw bad();
  if (!Array.isArray(facts) || facts.length < 1 || facts.length > MAX_TRANSCRIPT_FACTS) throw bad();
  const clean: TranscriptFact[] = [];
  for (const raw of facts as Record<string, unknown>[]) {
    const n = normalizeFact({ predicate: raw.predicate, object: raw.object, quote: "x", confidence: raw.confidence } as ExtractedFact);
    const { contactId, position, startSeconds, quoteStart, quoteLength } = raw;
    if (!n || typeof contactId !== "string" || !UUID.test(contactId)) throw bad();
    if (!isCount(position) || !isCount(startSeconds) || !isCount(quoteStart) || !isCount(quoteLength, 200) || quoteLength < 1) throw bad();
    clean.push({ ...n, contactId, position, startSeconds, quoteStart, quoteLength });
  }
  return { transcriptId, validFrom: new Date(validFrom), model, facts: clean };
}

async function handleTranscriptFacts(client: pg.PoolClient, proposal: StoredProposal): Promise<void> {
  const payload = parseTranscriptPayload(proposal.payload);
  const stale = () => new StaleProposalError("source-removed");
  const shown = await client.query<{ evidence_quote: string | null }>("select evidence_quote from proposals where id = $1", [proposal.id]);
  const shownQuote = shown.rows[0]?.evidence_quote ?? null;
  // the function takes the share lock and reads nothing outside the proposal's workspace
  const read = await client.query<{ position: number; start_seconds: number; text: string }>(
    "select position, start_seconds, text from public.meetings_read_cited_segments($1, $2::int[])",
    [payload.transcriptId, [...new Set(payload.facts.map((f) => f.position))]],
  );
  const rows = new Map(read.rows.map((r) => [r.position, r]));
  const rebuilt: { fact: TranscriptFact; quote: string }[] = [];
  for (const [i, fact] of payload.facts.entries()) {
    const row = rows.get(fact.position);
    if (!row || Math.floor(row.start_seconds) !== fact.startSeconds) throw stale();
    const quote = codePointSlice(row.text, fact.quoteStart, fact.quoteLength);
    if (quote === null || quote.trim() === "") throw stale();
    if (i === 0 && quote !== shownQuote) throw stale();
    rebuilt.push({ fact, quote });
  }
  const contactIds = [...new Set(rebuilt.map((r) => r.fact.contactId))].sort();
  const alive = await client.query<{ id: string }>("select id from contacts where id = any($1::uuid[]) and workspace_id = $2", [contactIds, proposal.workspaceId]);
  const present = new Set(alive.rows.map((r) => r.id));
  const actor = await currentActor(client);
  for (const contactId of contactIds) {
    if (!present.has(contactId)) continue;
    await writeFacts(client, {
      workspaceId: proposal.workspaceId,
      contactId,
      sourceId: payload.transcriptId,
      validFrom: payload.validFrom,
      model: payload.model,
      facts: rebuilt
        .filter((r) => r.fact.contactId === contactId)
        .map((r) => ({ predicate: r.fact.predicate, object: r.fact.object, quote: r.quote, confidence: r.fact.confidence, startSeconds: r.fact.startSeconds })),
      actor,
      sourceType: "transcript",
      task: "memory.extract_transcript",
    });
  }
}

async function handleFacts(client: pg.PoolClient, proposal: StoredProposal): Promise<void> {
  if (proposal.payload.kind === "memory.transcript_facts") return handleTranscriptFacts(client, proposal);
  if (proposal.payload.kind !== "memory.facts") throw new Error("unknown internal_write proposal kind");
  const payload = parsePayload(proposal.payload);
  const source = await client.query<{ source_id: string }>("select source_id from proposals where id = $1", [proposal.id]);
  const sourceId = source.rows[0]?.source_id;
  if (!sourceId) throw new Error("proposal has no source");
  const contact = await client.query("select 1 from contacts where id = $1 and workspace_id = $2", [payload.contactId, proposal.workspaceId]);
  if (contact.rowCount === 0) return;
  await writeFacts(client, {
    workspaceId: proposal.workspaceId,
    contactId: payload.contactId,
    sourceId,
    validFrom: payload.validFrom,
    model: payload.model,
    facts: payload.facts,
    actor: await currentActor(client),
  });
}

/** Registers the `internal_write` approval handler once at start-up; it dispatches on `payload.kind`. */
export function registerFactHandler(): void {
  registerHandler("internal_write", handleFacts);
}
