import type { Hono } from "hono";
import type pg from "pg";
import type { DealView } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { asObject, createdOrder, iso, mountResource, orNull, readFields, type Field, type Row } from "./helpers";

const FIELDS: Field[] = [
  { column: "name", keys: ["name"], required: true, kind: "text" },
  { column: "stage_id", keys: ["stageId", "stage_id"], kind: "uuid" },
  { column: "company_id", keys: ["companyId", "company_id"], kind: "uuid" },
  { column: "contact_id", keys: ["contactId", "contact_id"], kind: "uuid" },
  { column: "amount", keys: ["amount"], kind: "amount" },
];

export const DEAL_COLUMNS = "id, name, stage_id, company_id, contact_id, amount, created_at, updated_at, created_at::text as cursor_at";
export const dealView = (r: Row): DealView => ({
  id: r.id,
  name: String(r.name),
  stageId: orNull(r.stage_id),
  companyId: orNull(r.company_id),
  contactId: orNull(r.contact_id),
  amount: orNull(r.amount),
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

export function mountDeals(app: Hono<AppEnv>, pool: pg.Pool): void {
  mountResource<DealView>(app, pool, {
    path: "deals",
    table: "deals",
    listKey: "deals",
    columns: DEAL_COLUMNS,
    view: dealView,
    parse: (body, partial) => readFields(asObject(body), FIELDS, partial),
    order: createdOrder,
    recordsEdits: true,
  });
}
