/* eslint-disable @typescript-eslint/no-unused-vars -- stub: the developer replaces this file */
import type { AiRouter } from "@mycrm/ai";
import type pg from "pg";

export type TranscriptContact = { id: string; name: string };

export type ExtractTranscriptInput = { workspaceId: string; transcriptId: string; userId: string };

export type ExtractTranscriptResult =
  | { status: "done"; proposalId: string | null; written: number }
  | { status: "no_contacts" }
  | { status: "not_found" }
  | { status: "pending_exists"; proposalId: string }
  | { status: "skipped"; code: string };

export type ExtractTranscriptOptions = { report?: (line: string) => void };

export function transcriptContacts(_pool: pg.Pool, _workspaceId: string, _transcriptId: string): Promise<TranscriptContact[]> {
  return Promise.reject(new Error("not implemented"));
}

export function extractTranscriptFacts(
  _pool: pg.Pool,
  _ai: AiRouter,
  _input: ExtractTranscriptInput,
  _options: ExtractTranscriptOptions = {},
): Promise<ExtractTranscriptResult> {
  return Promise.reject(new Error("not implemented"));
}
