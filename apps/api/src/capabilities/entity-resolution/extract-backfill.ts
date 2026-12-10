import type { AiRouter } from "@mycrm/ai";
import type pg from "pg";

export type ExtractBackfillOptions = { pool: pg.Pool; ai: AiRouter; report?: (line: string) => void };

export function runExtractBackfillTick(options: ExtractBackfillOptions): Promise<void> {
  return Promise.reject(new Error(`not implemented (${typeof options})`));
}
