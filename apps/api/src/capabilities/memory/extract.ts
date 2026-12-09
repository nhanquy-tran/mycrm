import type { AiRouter } from "@mycrm/ai";
import type pg from "pg";
import type { AssertOutcome } from "./store";

/** Transient failure: the capture store retries the item. The message never holds mail text. */
export class ExtractionUnavailableError extends Error {}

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
  | { status: "done"; facts: { predicate: string; outcome: AssertOutcome | "skipped" }[]; proposalId: string | null };

export type ExtractOptions = { report?: (line: string) => void };

export function extractMailFacts(...args: [pg.Pool, AiRouter, ExtractInput, ExtractOptions?]): Promise<ExtractResult> {
  void args;
  return Promise.reject(new Error("not implemented"));
}
