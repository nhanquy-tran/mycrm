import type { AiRouter } from "@mycrm/ai";
import { runExtractBackfillTick } from "@mycrm/api/entity-resolution";
import type pg from "pg";
import type { Job } from "./worker";

export function extractBackfillJob(deps: { pool: pg.Pool; ai: AiRouter; report: (line: string) => void }): Job {
  return { name: "extract-backfill", run: () => runExtractBackfillTick(deps) };
}
