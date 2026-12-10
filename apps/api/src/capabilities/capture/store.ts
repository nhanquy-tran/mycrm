import type pg from "pg";
import type { Actor } from "@mycrm/shared";
import type { AiRouter } from "@mycrm/ai";
import { withWorkspace } from "../workspaces";
import { checkSender, checkThread, classifyMail } from "./tasks";

export type CaptureItemInput = {
  sourceId: string;
  sender: string;
  subject: string | null;
  snippet: string | null;
};

export type CaptureStore = {
  insertHeldItem(workspaceId: string, item: CaptureItemInput): Promise<void>;
  processHeldItem(workspaceId: string, sourceId: string): Promise<void>;
  listHeldSourceIds(workspaceId: string, limit: number): Promise<string[]>;
  resolveItem(workspaceId: string, sourceId: string): Promise<void>;
  resolvePendingItems(workspaceId: string, limit: number): Promise<void>;
};

// eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- resolvers that return nothing stay valid (CAP-59)
export type ItemResolver =(workspaceId: string, itemId: string) => Promise<void | { extractionSkipped: string }>;

export type CaptureStoreOptions = {
  resolver?: ItemResolver;
  isPermanent?: (err: unknown) => boolean;
  isHeld?: (err: unknown) => boolean;
  backoffMs?: number[];
};

const SYSTEM: Actor = { kind: "system", id: null };

export const insertHeldItemRow = (c: pg.PoolClient, workspaceId: string, item: CaptureItemInput) =>
  c.query(
    `insert into capture_items (workspace_id, source_id, sender, subject, snippet)
     values ($1, $2, $3, $4, $5)
     on conflict (workspace_id, source_id) do nothing`,
    [workspaceId, item.sourceId, item.sender, item.subject, item.snippet],
  );

const MAX_ATTEMPTS = 3;
const SWEEP_CAP = 50;
const DEFAULT_BACKOFF_MS = [1000, 4000];

const sleep = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

// Only a class name is ever stored: messages may quote mail text.
const errorName = (err: unknown): string => (err instanceof Error ? err.constructor.name : "Error").slice(0, 64);

export function pgCaptureStore(pool: pg.Pool, ai: AiRouter, options: CaptureStoreOptions = {}): CaptureStore {
  const { resolver, isPermanent = () => false, isHeld = () => false } = options;
  const backoffMs = options.backoffMs ?? DEFAULT_BACKOFF_MS;

  const setOutcome = (
    workspaceId: string,
    id: string,
    state: "pending" | "resolved" | "failed" | "extraction_skipped",
    error: string | null,
  ) =>
    withWorkspace(
      pool,
      workspaceId,
      (c) =>
        c.query(
          `update capture_items set resolve_state = $3, resolve_error = $4
           where workspace_id = $1 and id = $2 and resolve_state = 'pending'`,
          [workspaceId, id, state, error],
        ),
      SYSTEM,
    ).then(() => undefined);

  const resolveItem = async (workspaceId: string, sourceId: string): Promise<void> => {
    if (!resolver) return;
    const claimed = await withWorkspace(
      pool,
      workspaceId,
      async (c) =>
        (
          await c.query<{ id: string }>(
            `update capture_items set resolve_claimed_at = now()
             where workspace_id = $1 and source_id = $2 and status = 'released' and resolve_state = 'pending'
               and (resolve_claimed_at is null or resolve_claimed_at < now() - interval '5 minutes')
             returning id`,
            [workspaceId, sourceId],
          )
        ).rows[0],
      SYSTEM,
    );
    if (!claimed) return;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const result = await resolver(workspaceId, claimed.id);
        if (result && result.extractionSkipped) {
          return await setOutcome(workspaceId, claimed.id, "extraction_skipped", result.extractionSkipped);
        }
        return await setOutcome(workspaceId, claimed.id, "resolved", null);
      } catch (err) {
        if (isPermanent(err)) return setOutcome(workspaceId, claimed.id, "failed", errorName(err));
        if (isHeld(err)) return setOutcome(workspaceId, claimed.id, "pending", errorName(err));
        if (attempt < MAX_ATTEMPTS) await sleep(backoffMs[attempt - 1] ?? 0);
      }
    }
    await setOutcome(workspaceId, claimed.id, "pending", "retries_exhausted");
  };

  const tryResolve = (workspaceId: string, sourceId: string) =>
    resolveItem(workspaceId, sourceId).catch(() => undefined);

  const resolvePendingItems = async (workspaceId: string, limit: number): Promise<void> => {
    if (!resolver) return;
    const sources = await withWorkspace(
      pool,
      workspaceId,
      async (c) =>
        (
          await c.query<{ source_id: string }>(
            `select source_id from capture_items
             where workspace_id = $1 and status = 'released' and resolve_state = 'pending'
               and (resolve_claimed_at is null or resolve_claimed_at < now() - interval '5 minutes')
             order by resolve_claimed_at nulls first, received_at, id
             limit $2`,
            [workspaceId, Math.max(0, Math.min(limit, SWEEP_CAP))],
          )
        ).rows,
      SYSTEM,
    );
    for (const s of sources) await tryResolve(workspaceId, s.source_id);
  };

  const hold = (workspaceId: string, sourceId: string, senderVerdict: string | null, threadVerdict: string | null, reason: string) =>
    withWorkspace(
      pool,
      workspaceId,
      (c) =>
        c.query(
          `update capture_items set sender_verdict = $3, thread_verdict = $4, held_reason = $5
           where workspace_id = $1 and source_id = $2 and status = 'held' and kind is null`,
          [workspaceId, sourceId, senderVerdict, threadVerdict, reason],
        ),
      SYSTEM,
    ).then(() => undefined);

  return {
    resolveItem,
    resolvePendingItems,

    async insertHeldItem(workspaceId, item) {
      await withWorkspace(pool, workspaceId, (c) => insertHeldItemRow(c, workspaceId, item), SYSTEM);
    },

    async listHeldSourceIds(workspaceId, limit) {
      const rows = await withWorkspace(
        pool,
        workspaceId,
        async (c) =>
          (
            await c.query<{ source_id: string }>(
              `select source_id from capture_items
               where workspace_id = $1 and status = 'held' and kind is null
                 and (held_reason is null or held_reason not in ('sender', 'thread', 'input_invalid'))
               order by received_at, source_id
               limit $2`,
              [workspaceId, limit],
            )
          ).rows,
        SYSTEM,
      );
      return rows.map((r) => r.source_id);
    },

    async processHeldItem(workspaceId, sourceId) {
      const row = await withWorkspace(
        pool,
        workspaceId,
        async (c) =>
          (
            await c.query<{ sender: string; subject: string | null; snippet: string | null }>(
              "select sender, subject, snippet from capture_items where workspace_id = $1 and source_id = $2 and status = 'held' and kind is null",
              [workspaceId, sourceId],
            )
          ).rows[0],
        SYSTEM,
      );
      if (!row) return;

      const sender = await ai.run(checkSender, { sender: row.sender }, { workspaceId });
      if (!sender.ok) return hold(workspaceId, sourceId, null, null, sender.error);
      if (sender.output.verdict !== "allow") return hold(workspaceId, sourceId, "hold", null, "sender");

      const thread = await ai.run(
        checkThread,
        { subject: row.subject ?? "", snippet: row.snippet ?? "" },
        { workspaceId },
      );
      if (!thread.ok) return hold(workspaceId, sourceId, "allow", null, thread.error);
      if (thread.output.verdict !== "allow") return hold(workspaceId, sourceId, "allow", "hold", "thread");

      const cls = await ai.run(
        classifyMail,
        { sender: row.sender, subject: row.subject ?? "", snippet: row.snippet ?? "" },
        { workspaceId },
      );
      if (!cls.ok) return hold(workspaceId, sourceId, "allow", "allow", cls.error);

      if (cls.output.kind !== "business") {
        await withWorkspace(
          pool,
          workspaceId,
          (c) =>
            c.query(
              `update capture_items set kind = $3, sender_verdict = 'allow', thread_verdict = 'allow', held_reason = null
               where workspace_id = $1 and source_id = $2 and status = 'held' and kind is null`,
              [workspaceId, sourceId, cls.output.kind],
            ),
          SYSTEM,
        );
        return;
      }

      await withWorkspace(
        pool,
        workspaceId,
        (c) =>
          c.query(
            `update capture_items set status = 'released', kind = 'business', sender_verdict = 'allow',
               thread_verdict = 'allow', held_reason = null, released_at = now()
             where workspace_id = $1 and source_id = $2 and status = 'held' and kind is null`,
            [workspaceId, sourceId],
          ),
        SYSTEM,
      );
      await tryResolve(workspaceId, sourceId);
    },
  };
}
