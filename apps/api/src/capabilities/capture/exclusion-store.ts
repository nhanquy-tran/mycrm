import type pg from "pg";
import type { ExclusionKind, ExclusionRuleView } from "@mycrm/shared";
import { withWorkspace } from "../workspaces";
import { removeQuotes, type QuoteRemovers } from "./purge";
import { EXCLUSION_MATCH } from "./search";

export type ExclusionStore = {
  listExclusions: (workspaceId: string) => Promise<ExclusionRuleView[]>;
  addExclusion: (workspaceId: string, actorId: string, input: { kind: ExclusionKind; value: string }) => Promise<ExclusionRuleView>;
  removeExclusion: (workspaceId: string, actorId: string, id: string) => Promise<boolean>;
};

type Row = { id: string; kind: ExclusionKind; value: string; created_at: Date | string };

const view = (r: Row): ExclusionRuleView => ({
  id: r.id,
  kind: r.kind,
  value: r.value,
  createdAt: new Date(r.created_at).toISOString(),
});

export function pgExclusionStore(pool: pg.Pool, removers: QuoteRemovers): ExclusionStore {
  return {
    listExclusions: (workspaceId) =>
      withWorkspace(pool, workspaceId, async (tx) =>
        (
          await tx.query<Row>(
            "select id, kind, value, created_at from capture_exclusions order by created_at desc, id desc limit 500",
          )
        ).rows.map(view),
      ),
    addExclusion: (workspaceId, actorId, input) =>
      withWorkspace(
        pool,
        workspaceId,
        async (tx) => {
          const value = input.value.trim().toLowerCase();
          const r = await tx.query<Row>(
            "insert into capture_exclusions (workspace_id, kind, value) values ($1, $2, $3) returning id, kind, value, created_at",
            [workspaceId, input.kind, value],
          );
          if (input.kind !== "label") {
            const items = await tx.query<{ id: string; source_id: string }>(
              `select i.id::text as id, i.source_id
                 from capture_items i, (select $1::text as kind, $2::text as value) e
                where i.workspace_id = $3 and ${EXCLUSION_MATCH}`,
              [input.kind, value, workspaceId],
            );
            await removeQuotes(tx, removers, items.rows);
          }
          return view(r.rows[0] as Row);
        },
        { kind: "person", id: actorId },
      ),
    removeExclusion: (workspaceId, actorId, id) =>
      withWorkspace(
        pool,
        workspaceId,
        async (tx) => (await tx.query("delete from capture_exclusions where id = $1", [id])).rowCount === 1,
        { kind: "person", id: actorId },
      ),
  };
}
