import type pg from "pg";
import type { TimelineEntryView } from "@mycrm/shared";
import { withWorkspace } from "../workspaces";

export type ChangeBefore = { at: string; kind: string; id: string };

const AT = `(occurred_at at time zone 'UTC')`;

// audit events of one row, newest first by (at, kind, id); never carries column values
export async function listRowChanges(
  pool: pg.Pool,
  workspaceId: string,
  table: string,
  rowId: string,
  before: ChangeBefore | null,
  limit: number,
): Promise<TimelineEntryView[]> {
  const params: unknown[] = [workspaceId, table, rowId];
  let keyset = "";
  if (before) {
    params.push(before.at);
    const at = `$${params.length}::timestamp`;
    if (before.kind === "change") {
      params.push(before.id);
      keyset = `and (${AT} < ${at} or (${AT} = ${at} and id < $${params.length}::bigint))`;
    } else {
      keyset = before.kind > "change" ? `and ${AT} <= ${at}` : `and ${AT} < ${at}`;
    }
  }
  params.push(limit);
  const sql = `select id::text as id, to_char(${AT}, 'YYYY-MM-DD"T"HH24:MI:SS.US') as at,
                      operation, changed_columns, actor_kind, actor_id
               from audit_events
               where workspace_id = $1 and table_name = $2 and row_id = $3 ${keyset}
               order by ${AT} desc, id desc
               limit $${params.length}`;
  const rows = await withWorkspace(
    pool,
    workspaceId,
    async (c) =>
      (await c.query(sql, params)).rows as {
        id: string;
        at: string;
        operation: "insert" | "update" | "delete";
        changed_columns: string[];
        actor_kind: "person" | "agent" | "system";
        actor_id: string | null;
      }[],
  );
  return rows.map((r) => ({
    kind: "change",
    id: `change:${r.id}`,
    at: r.at,
    operation: r.operation,
    changedColumns: r.changed_columns,
    actorKind: r.actor_kind,
    actorId: r.actor_id,
  }));
}
