import type { Hono } from "hono";
import type pg from "pg";
import type { NoteView } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { asObject, createdOrder, iso, mountResource, orNull, readFields, readLinks, type Field, type Row } from "./helpers";

const FIELDS: Field[] = [{ column: "body", keys: ["body"], required: true, kind: "text" }];

export function mountNotes(app: Hono<AppEnv>, pool: pg.Pool): void {
  mountResource<NoteView>(app, pool, {
    path: "notes",
    table: "notes",
    listKey: "notes",
    columns: "id, body, deal_id, contact_id, company_id, created_at, updated_at, created_at::text as cursor_at",
    view: (r: Row) => ({
      id: r.id,
      body: String(r.body),
      dealId: orNull(r.deal_id),
      contactId: orNull(r.contact_id),
      companyId: orNull(r.company_id),
      createdAt: iso(r.created_at),
      updatedAt: iso(r.updated_at),
    }),
    parse: (body, partial) => {
      const input = asObject(body);
      return { ...readFields(input, FIELDS, partial), ...readLinks(input, partial) };
    },
    order: createdOrder,
  });
}
