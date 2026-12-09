import { Hono } from "hono";
import type pg from "pg";
import type { FieldEvidenceView } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { pgEvidenceStore, RECORD_TABLES, type EvidenceStore, type EvidenceView } from "./store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const toView = (r: EvidenceView): FieldEvidenceView => ({
  value: r.value,
  quote: r.quote,
  model: r.model,
  task: r.task,
  sourceType: r.sourceType as FieldEvidenceView["sourceType"],
  confidence: r.confidence,
  createdAt: r.createdAt,
});

export function evidenceRoutes(pool: pg.Pool, store: EvidenceStore = pgEvidenceStore(pool)): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/evidence/value", async (c) => {
    c.header("cache-control", "no-store");
    const recordTable = c.req.query("recordTable") ?? "";
    const recordId = c.req.query("recordId") ?? "";
    const field = c.req.query("field") ?? "";
    if (
      !(RECORD_TABLES as readonly string[]).includes(recordTable) ||
      !UUID.test(recordId) ||
      field.trim() === "" ||
      field.length > 100
    ) {
      return c.json({ error: "invalid_request" }, 400);
    }
    try {
      const rows = await store.listValues(c.get("session").workspaceId, { recordTable, recordId, field });
      const newest = rows[0];
      return c.json({ value: newest ? toView(newest) : null });
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  return app;
}
