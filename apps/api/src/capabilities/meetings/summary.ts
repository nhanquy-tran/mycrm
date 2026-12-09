import type { AiRouter } from "@mycrm/ai";
import type pg from "pg";
import type { Scope } from "./store";

export type SummarySegment = { start_seconds: number; speaker: string; text: string };
export type RawPoint = { text: string; cites: number[]; quote: string };
export type SummaryPoint = { text: string; cites: number[] };

export type SummaryView = {
  transcriptId: string;
  status: "claimed" | "done" | "held";
  reasonCode: string | null;
  points: SummaryPoint[];
  updatedAt: string;
};

export type SummariseInput = {
  workspaceId: string;
  transcriptId: string;
  /** The member who asked, or null for the worker (system). */
  userId: string | null;
  mode: "route" | "tick";
};

export type SummariseResult =
  | { status: "done"; points: SummaryPoint[] }
  | { status: "held"; reasonCode: string }
  | { status: "in_progress" }
  | { status: "not_found" }
  | { status: "unavailable" };

export type SummariseOptions = { report?: (line: string) => void };

export function keepSupportedPoints(...args: [points: RawPoint[], segments: SummarySegment[]]): SummaryPoint[] {
  throw new Error(`not implemented (${args.length})`);
}

export async function summariseTranscript(
  ...args: [pool: pg.Pool, ai: AiRouter, input: SummariseInput, options?: SummariseOptions]
): Promise<SummariseResult> {
  throw new Error(`not implemented (${args.length})`);
}

export async function getSummary(...args: [pool: pg.Pool, scope: Scope, transcriptId: string]): Promise<SummaryView | null> {
  throw new Error(`not implemented (${args.length})`);
}

export async function runSummariseTick(...args: [opts: { pool: pg.Pool; ai: AiRouter; report?: (line: string) => void }]): Promise<void> {
  throw new Error(`not implemented (${args.length})`);
}
