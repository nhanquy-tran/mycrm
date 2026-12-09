import type { AiRouter } from "@mycrm/ai";
import type { Actor } from "@mycrm/shared";
import type pg from "pg";
import { admit, createProposal } from "../decisions";
import { DEFAULT_CONFIDENCE_THRESHOLD } from "../evidence";
import { withWorkspace } from "../workspaces";
import { normalizeFact, writeFacts, type WrittenFact } from "./facts-write";
import type { AssertOutcome } from "./store";
import { extractTask, type ExtractedFact } from "./tasks";

/** Transient failure: the capture store retries the item. The message never holds mail text. */
export class ExtractionUnavailableError extends Error {
  constructor(readonly code: string) {
    super(`fact extraction unavailable: ${code}`);
    this.name = "ExtractionUnavailableError";
  }
}

export type ExtractInput = {
  workspaceId: string;
  itemId: string;
  contactId: string;
  sourceId: string;
  subject: string | null;
  snippet: string | null;
  receivedAt: Date | string;
};

export type ExtractResult =
  | { status: "skipped"; code: string }
  | { status: "done"; facts: { predicate: string; outcome: AssertOutcome | "skipped" }[]; proposalId: string | null; skippedRetired?: number };

export type ExtractOptions = { report?: (line: string) => void };

const SYSTEM: Actor = { kind: "system", id: null };
const TEXT_MAX = 1000;
const SKIP_CODES = new Set(["cap_reached", "budget_unavailable", "input_invalid", "invalid_output", "unknown_task"]);

const cut = (text: string | null): string => (text ?? "").slice(0, TEXT_MAX);

function filterFacts(raw: ExtractedFact[], subject: string, snippet: string): ExtractedFact[] {
  const haystack = `${subject}\n${snippet}`.toLowerCase();
  const seen = new Set<string>();
  const kept: ExtractedFact[] = [];
  for (const f of raw) {
    const n = normalizeFact(f);
    if (!n || n.confidence < DEFAULT_CONFIDENCE_THRESHOLD) continue;
    if (!haystack.includes(n.quote.toLowerCase())) continue;
    if (seen.has(n.predicate)) continue;
    seen.add(n.predicate);
    kept.push(n);
  }
  return kept;
}

export async function extractMailFacts(
  pool: pg.Pool,
  ai: AiRouter,
  input: ExtractInput,
  options: ExtractOptions = {},
): Promise<ExtractResult> {
  const { workspaceId, itemId } = input;
  const skip = (code: string): ExtractResult => {
    options.report?.(`extract skipped workspace=${workspaceId} item=${itemId} code=${code}`);
    return { status: "skipped", code };
  };
  const subject = cut(input.subject);
  const snippet = cut(input.snippet);
  if (subject === "" && snippet === "") return { status: "skipped", code: "empty" };

  const request = { workspaceId, actor: SYSTEM, actionClass: "internal_write" };
  const before = await withWorkspace(pool, workspaceId, (client) => admit(client, request), SYSTEM);
  if (before.decision === "refuse") return skip("not_admitted");

  const result = await ai.run(extractTask, { subject, snippet }, { workspaceId });
  if (!result.ok) {
    if (result.error === "refused_injection") return skip("invalid_output");
    if (SKIP_CODES.has(result.error)) return skip(result.error);
    throw new ExtractionUnavailableError(result.error);
  }

  const kept = filterFacts(result.output.facts, subject, snippet);
  if (kept.length === 0) return { status: "done", facts: [], proposalId: null };

  const parsed = new Date(input.receivedAt);
  const now = new Date();
  const validFrom = Number.isNaN(parsed.getTime()) || parsed.getTime() > now.getTime() ? now : parsed;

  type Outcome = { refused: true } | { refused: false; facts: WrittenFact[]; proposalId: string | null };
  let outcome: Outcome;
  try {
    outcome = await withWorkspace(
      pool,
      workspaceId,
      async (client): Promise<Outcome> => {
        const decision = await admit(client, request);
        if (decision.decision === "refuse") return { refused: true };
        if (decision.decision === "propose") {
          const proposal = await createProposal(client, {
            actionClass: "internal_write",
            payload: { kind: "memory.facts", contactId: input.contactId, validFrom: validFrom.toISOString(), model: result.model, facts: kept },
            summary: `${kept.length} facts about a contact from mail`,
            sourceType: "message",
            sourceId: input.sourceId,
            evidenceQuote: kept[0]?.quote ?? "",
            dedupeKey: `memory.extract:${input.sourceId}`,
          });
          return { refused: false, facts: [], proposalId: proposal.id };
        }
        const facts = await writeFacts(client, {
          workspaceId,
          contactId: input.contactId,
          sourceId: input.sourceId,
          validFrom,
          model: result.model,
          facts: kept,
          actor: SYSTEM,
        });
        return { refused: false, facts, proposalId: null };
      },
      SYSTEM,
    );
  } catch (err) {
    // a database or memory error rolled the whole item back; only a code leaves here, never mail text
    const code = (err as { code?: unknown }).code;
    throw new ExtractionUnavailableError(typeof code === "string" && /^[a-z_]+$/.test(code) ? code : "write_failed");
  }
  if (outcome.refused) return skip("not_admitted");
  const skippedRetired = outcome.facts.filter((f) => f.outcome === "skipped_retired").length;
  if (skippedRetired > 0) options.report?.(`extract skipped_retired workspace=${workspaceId} item=${itemId} count=${skippedRetired}`);
  return { status: "done", facts: outcome.facts, proposalId: outcome.proposalId, skippedRetired };
}
