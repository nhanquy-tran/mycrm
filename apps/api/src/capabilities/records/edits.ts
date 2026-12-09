import type pg from "pg";
import { evidenceTx } from "../evidence";

const viewName = (column: string): string => column.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

// One person edit per written column, in the transaction of the row write; on create a null was not typed.
export async function recordEdits(
  tx: pg.PoolClient,
  session: { workspaceId: string; userId: string },
  table: string,
  recordId: string,
  values: Record<string, string | number | null>,
  skipNull: boolean,
): Promise<void> {
  const evidence = evidenceTx(tx);
  const actor = { kind: "person", id: session.userId } as const;
  for (const [column, value] of Object.entries(values)) {
    if (skipNull && value === null) continue;
    await evidence.recordPersonEdit(
      session.workspaceId,
      { recordTable: table, recordId, field: viewName(column), value: value === null ? null : String(value) },
      actor,
    );
  }
}
