import type { AiRouter } from "@mycrm/ai";
import type pg from "pg";
import type { Job } from "./worker";

export function extractBackfillJob(deps: { pool: pg.Pool; ai: AiRouter; report: (line: string) => void }): Job {
  return { name: "extract-backfill", run: () => Promise.reject(new Error(`not implemented (${typeof deps})`)) };
}
