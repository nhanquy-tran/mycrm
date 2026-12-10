import type { AiRouter } from "@mycrm/ai";
import type pg from "pg";
import { claimSkippedItems, expireOldSkipped, releaseSkippedClaims, settleSkippedItem } from "../capture";
import { listSyncTargets } from "../connections";
import { ItemNotFoundError, ItemNotReleasedError, resolveReleasedItem } from "./captured";

export type ExtractBackfillOptions = { pool: pg.Pool; ai: AiRouter; report?: (line: string) => void };

const BATCH = 20;

// Only a class name is stored or reported: messages may quote mail text.
const errorName = (err: unknown): string => (err instanceof Error ? err.constructor.name : "Error").slice(0, 64);

async function backfillWorkspace(options: ExtractBackfillOptions, workspaceId: string, report: (line: string) => void): Promise<void> {
  const { pool, ai } = options;
  await expireOldSkipped(pool, workspaceId);
  const items = await claimSkippedItems(pool, workspaceId, BATCH);
  for (const [index, item] of items.entries()) {
    try {
      const result = await resolveReleasedItem(pool, { workspaceId, itemId: item.id }, { ai, report });
      if (result.extractionSkipped) {
        await releaseSkippedClaims(pool, workspaceId, items.slice(index).map((i) => i.id));
        return;
      }
      await settleSkippedItem(pool, workspaceId, item.id, "resolved", null);
    } catch (err) {
      if (err instanceof ItemNotFoundError || err instanceof ItemNotReleasedError) continue;
      report(`extract backfill failed workspace=${workspaceId} item=${item.id} code=${errorName(err)}`);
      await settleSkippedItem(pool, workspaceId, item.id, "extraction_skipped", errorName(err)).catch(() => undefined);
    }
  }
}

export async function runExtractBackfillTick(options: ExtractBackfillOptions): Promise<void> {
  const report = options.report ?? ((line: string) => console.error(line));
  let workspaces: string[];
  try {
    workspaces = [...new Set((await listSyncTargets(options.pool)).map((t) => t.workspaceId))];
  } catch (err) {
    report(`extract backfill failed workspace=- code=${errorName(err)}`);
    return;
  }
  for (const workspaceId of workspaces) {
    try {
      await backfillWorkspace(options, workspaceId, report);
    } catch (err) {
      report(`extract backfill failed workspace=${workspaceId} code=${errorName(err)}`);
    }
  }
}
