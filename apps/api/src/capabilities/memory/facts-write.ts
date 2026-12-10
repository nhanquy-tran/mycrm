import type { Actor } from "@mycrm/shared";
import type pg from "pg";
import { evidenceTx } from "../evidence";
import { memoryTx, MemoryError, personRetiredSince, type AssertOutcome } from "./store";
import type { ExtractedFact } from "./tasks";

export const TASK_NAME = "memory.extract";

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/** Trims and checks one fact's lengths; returns null when it must be dropped. Confidence is checked by the caller. */
export function normalizeFact(f: ExtractedFact): ExtractedFact | null {
  if (!f || typeof f.predicate !== "string" || typeof f.object !== "string" || typeof f.quote !== "string") return null;
  if (typeof f.confidence !== "number" || !Number.isFinite(f.confidence) || f.confidence < 0 || f.confidence > 1) return null;
  const predicate = f.predicate.trim().toLowerCase();
  const object = f.object.trim();
  const quote = f.quote.trim();
  if (predicate.length < 1 || predicate.length > 60 || CONTROL.test(predicate)) return null;
  if (object.length < 1 || object.length > 200) return null;
  if (quote.length < 1 || quote.length > 200) return null;
  return { predicate, object, quote, confidence: f.confidence };
}

export type WriteFactsInput = {
  workspaceId: string;
  contactId: string;
  sourceId: string;
  validFrom: Date;
  model: string;
  facts: (ExtractedFact & { startSeconds?: number })[];
  actor: Actor;
  /** Defaults to a mail message and the mail extraction task. */
  sourceType?: "message" | "transcript";
  task?: string;
};

export type WrittenFact = { predicate: string; outcome: AssertOutcome | "skipped" };

/** Writes evidence and facts on the caller's workspace transaction; any error other than an old mail aborts the caller. */
export async function writeFacts(client: pg.PoolClient, input: WriteFactsInput): Promise<WrittenFact[]> {
  const { workspaceId, contactId } = input;
  const sourceType = input.sourceType ?? "message";
  const task = input.task ?? TASK_NAME;
  const evidence = evidenceTx(client);
  const memory = memoryTx(client);
  const out: WrittenFact[] = [];
  // a stable order keeps two runs on one contact from locking predicates in opposite orders
  const ordered = [...input.facts].sort((a, b) => (a.predicate < b.predicate ? -1 : a.predicate > b.predicate ? 1 : 0));
  for (const f of ordered) {
    // the lock assertFact takes: after it, rows committed by a concurrent run are visible to findValue
    await client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`${workspaceId}:contacts:${contactId}:${f.predicate}`]);
    // skip before evidence: a fact a person retired leaves no field_values row
    if (await personRetiredSince(client, workspaceId, "contacts", contactId, f.predicate, f.object, input.validFrom)) {
      out.push({ predicate: f.predicate, outcome: "skipped_retired" });
      continue;
    }
    const field = `fact:${f.predicate}`;
    const found = await evidence.findValue(workspaceId, {
      recordTable: "contacts",
      recordId: contactId,
      field,
      sourceId: input.sourceId,
      value: f.object,
      sourceType,
    });
    const row =
      found ??
      (await evidence.insertValue(workspaceId, {
        recordTable: "contacts",
        recordId: contactId,
        field,
        value: f.object,
        sourceType,
        sourceId: input.sourceId,
        quote: f.quote,
        model: input.model,
        task,
        confidence: f.confidence,
        ...(f.startSeconds !== undefined && { startSeconds: f.startSeconds }),
      }));
    try {
      const res = await memory.assertFact(
        workspaceId,
        { subjectType: "contacts", subjectId: contactId, predicate: f.predicate, object: f.object, source: "ai", evidenceId: row.id, validFrom: input.validFrom },
        input.actor,
      );
      out.push({ predicate: f.predicate, outcome: res.outcome });
    } catch (err) {
      if (err instanceof MemoryError && err.code === "valid_from_before_current") out.push({ predicate: f.predicate, outcome: "skipped" });
      else throw err;
    }
  }
  return out;
}
