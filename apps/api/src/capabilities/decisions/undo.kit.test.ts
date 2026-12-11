import { randomUUID } from "node:crypto";
import type { ActionClass } from "@mycrm/shared";
import type pg from "pg";
import { registerHandler, registerUndo, UndoConflict } from "./index";

type Payload = { kind?: string; companyId?: string; before?: string; after?: string; marker?: string };
type Inverse = { companyId: string; field: string; before: string; expect: string };

let registered = false;

// internal_write sets a company name and returns the inverse; its undo restores the name unless it changed, or (kind "throw")
// writes a marker company and then throws. record_create and delete have a handler but internal_write is the only class with an undo
// function, except delete, which has one so that the refused-person case reaches admit before any undo runs.
export function registerUndoHandlers(): void {
  if (registered) return;
  registered = true;
  registerHandler("internal_write", async (client, proposal) => {
    const p = proposal.payload as Payload;
    await client.query("update companies set name = $2 where id = $1", [p.companyId, p.after]);
    const inverse: Inverse = { companyId: p.companyId ?? "", field: "name", before: p.before ?? "", expect: p.after ?? "" };
    return { inverse };
  });
  const undo = async (client: pg.PoolClient, proposal: { id: string; payload: Record<string, unknown> }) => {
    const p = proposal.payload as Payload;
    const inv = (await client.query<{ inverse: Inverse }>("select inverse from proposals where id = $1", [proposal.id])).rows[0]?.inverse;
    if (!inv) throw new Error("no inverse");
    await client.query(
      "insert into companies (workspace_id, name) values (nullif(current_setting('app.workspace_id', true), '')::uuid, $1)",
      [`undo-ran-${p.marker ?? "none"}`],
    );
    if (p.kind === "throw") throw new Error("undo broke");
    const now = (await client.query<{ name: string }>("select name from companies where id = $1", [inv.companyId])).rows[0]?.name;
    if (now !== inv.expect) throw new UndoConflict();
    await client.query("update companies set name = $2 where id = $1", [inv.companyId, inv.before]);
  };
  registerUndo("internal_write", undo);
  registerUndo("delete", undo);
}

export type Seed = {
  actionClass?: ActionClass;
  status?: "pending" | "done";
  inverse?: Inverse | null;
  payload?: Payload;
};

/** Inserts a proposal as the table owner (no RLS), plus a company whose name is `after` when the action "ran". */
export async function seed(pool: pg.Pool, ws: string, over: Seed = {}) {
  const marker = `m-${randomUUID()}`;
  const before = `before-${marker}`;
  const after = `after-${marker}`;
  const company = (
    await pool.query<{ id: string }>("insert into companies (workspace_id, name) values ($1, $2) returning id", [
      ws,
      over.status === "pending" ? before : after,
    ])
  ).rows[0]?.id as string;
  const inverse: Inverse | null =
    over.inverse === undefined ? { companyId: company, field: "name", before, expect: after } : over.inverse;
  const payload: Payload = { companyId: company, before, after, marker, ...over.payload };
  const id = (
    await pool.query<{ id: string }>(
      `insert into proposals (workspace_id, action_class, payload, summary, source_type, source_id, evidence_quote, status, decided_at, inverse)
       values ($1, $2, $3, 'Rename Acme', 'message', $4, 'rename it', $5, case when $5 = 'pending' then null else now() end, $6) returning id`,
      [ws, over.actionClass ?? "internal_write", JSON.stringify(payload), `msg-${randomUUID()}`, over.status ?? "done", inverse ? JSON.stringify(inverse) : null],
    )
  ).rows[0]?.id as string;
  return { id, company, marker, before, after };
}
