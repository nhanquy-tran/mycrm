import type pg from "pg";
import { admit } from "../decisions";
import { evidenceTx, type EvidenceInput } from "../evidence";
import { withWorkspace } from "../workspaces";
import { readFields, type Field } from "./helpers";

export type ApplyAiValueOptions = { client?: pg.PoolClient };

export class NotAdmittedError extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}
export type ApplyAiValueResult = { applied: boolean; reason?: "locked" };

export type ApplyAiValue = (
  pool: pg.Pool,
  workspaceId: string,
  input: EvidenceInput,
  options: ApplyAiValueOptions,
) => Promise<ApplyAiValueResult>;

const text = (column: string, required = false): Field => ({ column, keys: [], required, kind: "text" });
const uuid = (column: string): Field => ({ column, keys: [], kind: "uuid" });

// View property name -> column rules; the evidence allow-list uses the same names.
const FIELDS: Record<string, Record<string, Field>> = {
  contacts: {
    firstName: text("first_name", true),
    lastName: text("last_name"),
    email: text("email"),
    phone: text("phone"),
    title: text("title"),
    companyId: uuid("company_id"),
  },
  companies: { name: text("name", true), domain: text("domain") },
  deals: {
    name: text("name", true),
    stageId: uuid("stage_id"),
    companyId: uuid("company_id"),
    contactId: uuid("contact_id"),
    amount: { column: "amount", keys: [], kind: "amount" },
  },
};

async function apply(client: pg.PoolClient, workspaceId: string, input: EvidenceInput, field: Field, value: string | number | null) {
  const admission = await admit(client, { workspaceId, actor: { kind: "system", id: null }, actionClass: "internal_write" });
  if (admission.decision !== "run") throw new NotAdmittedError(admission.reason);
  const evidence = evidenceTx(client);
  const locked = await client.query(`select id from ${input.recordTable} where id = $1 for update`, [input.recordId]);
  if (locked.rows.length === 0) throw new Error("record not found");
  await evidence.insertValue(workspaceId, { ...input, value: value === null ? null : String(value) });
  const winner = await evidence.getWinningValue(workspaceId, {
    recordTable: input.recordTable,
    recordId: input.recordId,
    field: input.field,
  });
  if (winner?.source === "person") return { applied: false, reason: "locked" as const };
  await client.query(`update ${input.recordTable} set ${field.column} = $1, updated_at = now() where id = $2`, [value, input.recordId]);
  return { applied: true };
}

export const applyAiValue: ApplyAiValue = async (pool, workspaceId, input, options) => {
  const field = Object.hasOwn(FIELDS, input.recordTable) ? FIELDS[input.recordTable]?.[input.field] : undefined;
  if (!field) throw new Error(`field ${String(input.field)} is not allowed on ${String(input.recordTable)}`);
  const parsed = readFields({ [field.column]: input.value }, [{ ...field, keys: [field.column] }], true);
  const value = parsed[field.column] ?? null;
  const { client } = options;
  if (client) return apply(client, workspaceId, input, field, value);
  return withWorkspace(pool, workspaceId, (c) => apply(c, workspaceId, input, field, value), { kind: "system", id: null });
};
