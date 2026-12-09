import type { Hono } from "hono";
import type pg from "pg";
import type { TaskView } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { asObject, createdOrder, iso, isoOrNull, mountResource, orNull, readFields, readLinks, type Field, type Row } from "./helpers";

const FIELDS: Field[] = [
  { column: "title", keys: ["title"], required: true, kind: "text" },
  { column: "due_at", keys: ["dueAt", "due_at"], kind: "timestamp" },
  { column: "completed_at", keys: ["completedAt", "completed_at"], kind: "timestamp" },
];

export function mountTasks(app: Hono<AppEnv>, pool: pg.Pool): void {
  mountResource<TaskView>(app, pool, {
    path: "tasks",
    table: "tasks",
    listKey: "tasks",
    columns: "id, title, deal_id, contact_id, company_id, due_at, completed_at, created_at, updated_at, created_at::text as cursor_at",
    view: (r: Row) => ({
      id: r.id,
      title: String(r.title),
      dealId: orNull(r.deal_id),
      contactId: orNull(r.contact_id),
      companyId: orNull(r.company_id),
      dueAt: isoOrNull(r.due_at),
      completedAt: isoOrNull(r.completed_at),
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
