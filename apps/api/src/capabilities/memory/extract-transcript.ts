import type { AiRouter } from "@mycrm/ai";
import type { Actor } from "@mycrm/shared";
import type pg from "pg";
import { admit, createProposal } from "../decisions";
import { DEFAULT_CONFIDENCE_THRESHOLD } from "../evidence";
import { withWorkspace } from "../workspaces";
import { ExtractionUnavailableError } from "./extract";
import { normalizeFact, writeFacts, type WrittenFact } from "./facts-write";
import {
  extractTranscriptTask,
  MAX_TRANSCRIPT_CONTACTS,
  MAX_TRANSCRIPT_SEGMENTS,
  SEGMENT_TEXT_MAX,
  type TranscriptExtractedFact,
} from "./tasks";

export type TranscriptContact = { id: string; name: string };

export type ExtractTranscriptInput = { workspaceId: string; transcriptId: string; userId: string };

export type ExtractTranscriptResult =
  | { status: "done"; proposalId: string | null; written: number }
  | { status: "no_contacts" }
  | { status: "not_found" }
  | { status: "pending_exists"; proposalId: string }
  | { status: "skipped"; code: string };

export type ExtractTranscriptOptions = { report?: (line: string) => void };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SKIP_CODES = new Set(["cap_reached", "budget_unavailable", "input_invalid", "invalid_output", "unknown_task", "refused_injection"]);
const SOURCE_TASK = "memory.extract_transcript";

const CONTACTS_SQL = `
  select c.id, btrim(concat_ws(' ', c.first_name, c.last_name)) as name
    from contacts c
   where c.workspace_id = $1
     and lower(btrim(c.email)) in (
       select lower(btrim(a))
         from capture_calendar_events e, unnest(e.attendees) as a
        where e.workspace_id = $1
          and e.id = (select t.calendar_event_id from transcripts t where t.id = $2 and t.workspace_id = $1))
   order by c.id
   limit ${MAX_TRANSCRIPT_CONTACTS}`;

async function contactsOn(client: pg.PoolClient, workspaceId: string, transcriptId: string): Promise<TranscriptContact[]> {
  const r = await client.query<TranscriptContact>(CONTACTS_SQL, [workspaceId, transcriptId]);
  return r.rows;
}

/** The contacts a transcript's facts may be about: attendees of its linked event that match a contact email. */
export async function transcriptContacts(pool: pg.Pool, workspaceId: string, transcriptId: string): Promise<TranscriptContact[]> {
  if (!UUID.test(transcriptId)) return [];
  return withWorkspace(pool, workspaceId, (client) => contactsOn(client, workspaceId, transcriptId), { kind: "system", id: null });
}

/** The text of `text` from code point `start` for `length` code points, or null when it does not fit. */
export function codePointSlice(text: string, start: number, length: number): string | null {
  const points = Array.from(text);
  if (start < 0 || length < 1 || start + length > points.length) return null;
  return points.slice(start, start + length).join("");
}

function locate(text: string, quote: string): { start: number; length: number } | null {
  const hay = Array.from(text, (c) => c.toLowerCase());
  const needle = Array.from(quote, (c) => c.toLowerCase());
  for (let i = 0; i + needle.length <= hay.length; i++) {
    let j = 0;
    while (j < needle.length && hay[i + j] === needle[j]) j++;
    if (j === needle.length) return { start: i, length: needle.length };
  }
  return null;
}

type Segment = { position: number; start_seconds: number; speaker: string; text: string };

export type KeptFact = {
  contact: number;
  predicate: string;
  object: string;
  confidence: number;
  position: number;
  startSeconds: number;
  quoteStart: number;
  quoteLength: number;
  quote: string;
};

/** Keeps the facts whose quote is in the cited segment, with the quote's place; one fact per contact and predicate. */
export function keepSupportedFacts(raw: TranscriptExtractedFact[], contactCount: number, segments: Segment[]): KeptFact[] {
  const byPosition = new Map(segments.map((s) => [s.position, s]));
  const seen = new Set<string>();
  const kept: KeptFact[] = [];
  for (const f of raw) {
    if (!Number.isInteger(f.contact) || f.contact < 0 || f.contact >= contactCount) continue;
    const segment = Number.isInteger(f.segment) ? byPosition.get(f.segment) : undefined;
    if (!segment) continue;
    const n = normalizeFact(f);
    if (!n || n.confidence < DEFAULT_CONFIDENCE_THRESHOLD) continue;
    const key = `${f.contact}:${n.predicate}`;
    if (seen.has(key)) continue;
    const at = locate(segment.text, n.quote);
    if (!at) continue;
    const quote = codePointSlice(segment.text, at.start, at.length);
    if (quote === null) continue;
    seen.add(key);
    kept.push({
      contact: f.contact,
      predicate: n.predicate,
      object: n.object,
      confidence: n.confidence,
      position: segment.position,
      startSeconds: Math.floor(segment.start_seconds),
      quoteStart: at.start,
      quoteLength: at.length,
      quote,
    });
  }
  return kept;
}

const squash = (text: string): string => text.replace(/\s+/g, " ").trim();
// the same masking as the ask capability (which imports this one, so it cannot be imported here); applied per token
const mask = (text: string): string => text.split(/(\s+)/).map((t) => (t.includes("@") ? t.replace(/\S+@\S+/g, "[email]") : t)).join("");
const line = (s: Segment): string => `[${s.position}] ${squash(mask(s.speaker))}: ${squash(mask(s.text)).slice(0, SEGMENT_TEXT_MAX)}`;

type Prepared =
  | { kind: "not_found" }
  | { kind: "no_contacts" }
  | { kind: "refused" }
  | { kind: "pending"; proposalId: string }
  | { kind: "ready"; contacts: TranscriptContact[]; segments: Segment[]; prev: string };

type Written =
  | { kind: "not_found" }
  | { kind: "no_contacts" }
  | { kind: "refused" }
  | { kind: "done"; proposalId: string | null; written: number };

const codeOf = (err: unknown, fallback: string): string => {
  const code = (err as { code?: unknown }).code;
  return typeof code === "string" && /^[a-z_]+$/.test(code) ? code : fallback;
};

export async function extractTranscriptFacts(
  pool: pg.Pool,
  ai: AiRouter,
  input: ExtractTranscriptInput,
  options: ExtractTranscriptOptions = {},
): Promise<ExtractTranscriptResult> {
  const { workspaceId, transcriptId } = input;
  if (!UUID.test(transcriptId)) return { status: "not_found" };
  const actor: Actor = { kind: "person", id: input.userId };
  // admit lets a person run every internal write; the extraction is an AI action, so the workspace's autonomy level decides
  const request = { workspaceId, actor: { kind: "system", id: null } as Actor, actionClass: "internal_write" };
  const skip = (code: string): ExtractTranscriptResult => {
    options.report?.(`transcript extract skipped workspace=${workspaceId} transcript=${transcriptId} code=${code}`);
    return { status: "skipped", code };
  };

  let prepared: Prepared;
  try {
    prepared = await withWorkspace(
      pool,
      workspaceId,
      async (client): Promise<Prepared> => {
        const exists = await client.query("select 1 from transcripts where id = $1 and workspace_id = $2", [transcriptId, workspaceId]);
        if (exists.rows.length === 0) return { kind: "not_found" };
        const contacts = await contactsOn(client, workspaceId, transcriptId);
        if (contacts.length === 0) return { kind: "no_contacts" };
        if ((await admit(client, request)).decision === "refuse") return { kind: "refused" };
        const newest = await client.query<{ id: string; status: string }>(
          `select id, status from proposals where workspace_id = $1 and source_type = 'transcript' and source_id = $2
            order by created_at desc, id desc limit 1`,
          [workspaceId, transcriptId],
        );
        const last = newest.rows[0];
        if (last?.status === "pending") return { kind: "pending", proposalId: last.id };
        const segments = await client.query<Segment>(
          `select position, start_seconds, speaker, text from transcript_segments
            where transcript_id = $1 and workspace_id = $2 order by position limit ${MAX_TRANSCRIPT_SEGMENTS}`,
          [transcriptId, workspaceId],
        );
        return { kind: "ready", contacts, segments: segments.rows, prev: last?.id ?? "first" };
      },
      actor,
    );
  } catch (err) {
    throw new ExtractionUnavailableError(codeOf(err, "read_failed"));
  }
  if (prepared.kind === "not_found") return { status: "not_found" };
  if (prepared.kind === "no_contacts") return { status: "no_contacts" };
  if (prepared.kind === "refused") return skip("not_admitted");
  if (prepared.kind === "pending") return { status: "pending_exists", proposalId: prepared.proposalId };

  const { contacts, segments } = prepared;
  let result;
  try {
    result = await ai.run(
      extractTranscriptTask,
      { contacts: contacts.map((c, index) => ({ index, name: squash(mask(c.name)) })), segments: segments.map(line) },
      { workspaceId },
    );
  } catch {
    throw new ExtractionUnavailableError("provider_error");
  }
  if (!result.ok) {
    if (SKIP_CODES.has(result.error)) return skip(result.error);
    throw new ExtractionUnavailableError(result.error);
  }

  const kept = keepSupportedFacts(result.output.facts, contacts.length, segments);
  if (kept.length === 0) return { status: "done", proposalId: null, written: 0 };
  const model = result.model;

  let outcome: Written;
  try {
    outcome = await withWorkspace(
      pool,
      workspaceId,
      async (client): Promise<Written> => {
        const meta = await client.query<{ created_at: Date }>("select created_at from transcripts where id = $1 and workspace_id = $2", [transcriptId, workspaceId]);
        const validFrom = meta.rows[0]?.created_at;
        if (!validFrom) return { kind: "not_found" };
        const current = new Map((await contactsOn(client, workspaceId, transcriptId)).map((c) => [c.id, c]));
        const live = kept.filter((f) => {
          const id = contacts[f.contact]?.id;
          return id !== undefined && current.has(id);
        });
        if (live.length === 0) return { kind: "no_contacts" };

        // the share lock keeps the transcript while this transaction runs; a segment that changed since the read drops its fact
        const cited = await client.query<{ position: number; start_seconds: number; text: string }>(
          "select position, start_seconds, text from public.meetings_read_cited_segments($1, $2::int[])",
          [transcriptId, [...new Set(live.map((f) => f.position))]],
        );
        const rows = new Map(cited.rows.map((r) => [r.position, r]));
        const facts = live.filter((f) => {
          const row = rows.get(f.position);
          return row !== undefined && Math.floor(row.start_seconds) === f.startSeconds && codePointSlice(row.text, f.quoteStart, f.quoteLength) === f.quote;
        });
        if (facts.length === 0) return { kind: "done", proposalId: null, written: 0 };

        const decision = await admit(client, request);
        if (decision.decision === "refuse") return { kind: "refused" };
        if (decision.decision === "propose") {
          const first = facts[0];
          const proposal = await createProposal(client, {
            actionClass: "internal_write",
            payload: {
              kind: "memory.transcript_facts",
              transcriptId,
              validFrom: validFrom.toISOString(),
              model,
              facts: facts.map((f) => ({
                contactId: contacts[f.contact]?.id,
                predicate: f.predicate,
                object: f.object,
                confidence: f.confidence,
                position: f.position,
                startSeconds: f.startSeconds,
                quoteStart: f.quoteStart,
                quoteLength: f.quoteLength,
              })),
            },
            summary: `${facts.length} facts about meeting attendees`,
            sourceType: "transcript",
            sourceId: transcriptId,
            evidenceQuote: first?.quote ?? "",
            dedupeKey: `memory.transcript:${transcriptId}:${prepared.prev}`,
          });
          return { kind: "done", proposalId: proposal.id, written: 0 };
        }

        const byContact = new Map<string, KeptFact[]>();
        for (const f of facts) {
          const id = contacts[f.contact]?.id ?? "";
          byContact.set(id, [...(byContact.get(id) ?? []), f]);
        }
        const all: WrittenFact[] = [];
        for (const id of [...byContact.keys()].sort()) {
          all.push(
            ...(await writeFacts(client, {
              workspaceId,
              contactId: id,
              sourceId: transcriptId,
              validFrom,
              model,
              facts: (byContact.get(id) ?? []).map((f) => ({ predicate: f.predicate, object: f.object, quote: f.quote, confidence: f.confidence, startSeconds: f.startSeconds })),
              actor,
              sourceType: "transcript",
              task: SOURCE_TASK,
            })),
          );
        }
        return { kind: "done", proposalId: null, written: all.filter((w) => w.outcome !== "skipped" && w.outcome !== "skipped_retired").length };
      },
      actor,
    );
  } catch (err) {
    throw new ExtractionUnavailableError(codeOf(err, "write_failed"));
  }
  if (outcome.kind === "not_found") return { status: "not_found" };
  if (outcome.kind === "no_contacts") return { status: "no_contacts" };
  if (outcome.kind === "refused") return skip("not_admitted");
  return { status: "done", proposalId: outcome.proposalId, written: outcome.written };
}
