import type pg from "pg";
import { createPlatformRouter, type AiRouter, type InWorkspace } from "@mycrm/ai";
import { listSyncTargets } from "../connections";
import { withAppRole, withWorkspace } from "../workspaces";
import type { CaptureStore } from "./store";

export type ReleaseStore = Pick<CaptureStore, "processHeldItem" | "listHeldSourceIds">;

const BATCH_LIMIT = 50;

export async function listHeldWorkspaces(pool: pg.Pool): Promise<string[]> {
  const res = await withAppRole(pool, (c) => c.query<{ list_held_workspaces: string }>("select list_held_workspaces()"));
  return res.rows.map((r) => r.list_held_workspaces);
}

// Reports ids and an error code only; the message may quote mail text.
function describe(workspaceId: string, sourceId: string | null, err: unknown): string {
  const code = typeof err === "object" && err !== null && "code" in err ? String((err as { code: unknown }).code) : "error";
  return `release failed workspace=${workspaceId} source=${sourceId ?? "-"} code=${code}`;
}

export async function runReleaseTick(opts: {
  pool: pg.Pool;
  store: ReleaseStore;
  report?: (message: string) => void;
}): Promise<void> {
  const report = opts.report ?? ((m: string) => console.error(m));
  let workspaces: string[];
  try {
    workspaces = await listHeldWorkspaces(opts.pool);
  } catch (err) {
    report(describe("-", null, err));
    return;
  }
  for (const workspaceId of workspaces) {
    let ids: string[];
    try {
      ids = await opts.store.listHeldSourceIds(workspaceId, BATCH_LIMIT);
    } catch (err) {
      report(describe(workspaceId, null, err));
      continue;
    }
    for (const sourceId of ids) {
      try {
        await opts.store.processHeldItem(workspaceId, sourceId);
      } catch (err) {
        report(describe(workspaceId, sourceId, err));
      }
    }
  }
}

export async function runResolveTick(opts: {
  pool: pg.Pool;
  store: Pick<CaptureStore, "resolvePendingItems">;
  report?: (message: string) => void;
}): Promise<void> {
  const report = opts.report ?? ((m: string) => console.error(m));
  let workspaces: string[];
  try {
    workspaces = [...new Set((await listSyncTargets(opts.pool)).map((t) => t.workspaceId))];
  } catch (err) {
    report(describe("-", null, err));
    return;
  }
  for (const workspaceId of workspaces) {
    try {
      await opts.store.resolvePendingItems(workspaceId, BATCH_LIMIT);
    } catch (err) {
      report(describe(workspaceId, null, err));
    }
  }
}

export function createCaptureRouter(opts: {
  pool: pg.Pool;
  env: Record<string, string | undefined>;
  encryptionKey: Buffer;
  fetch: typeof globalThis.fetch;
}): AiRouter {
  return createPlatformRouter({
    inWorkspace: ((id, fn, actor) => withWorkspace(opts.pool, id, fn, actor)) as InWorkspace,
    env: opts.env,
    fetch: opts.fetch,
    encryptionKey: opts.encryptionKey,
  });
}
