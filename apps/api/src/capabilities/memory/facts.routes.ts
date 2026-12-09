import { Hono } from "hono";
import type pg from "pg";
import type { AppEnv } from "../../app";
import { listFactsPage } from "./facts-read";
import { MemoryError } from "./store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TABLES = ["contacts", "companies", "deals"];
const AS_OF = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;

export function factsRoutes(pool: pg.Pool): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/records/:table/:id/facts", async (c) => {
    c.header("cache-control", "no-store");
    const table = c.req.param("table");
    const id = c.req.param("id");
    if (!TABLES.includes(table) || !UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const asOf = c.req.query("asOf");
    if (asOf !== undefined && (!AS_OF.test(asOf) || Number.isNaN(new Date(asOf).getTime()))) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const cursor = c.req.query("cursor");
    try {
      const page = await listFactsPage(pool, c.get("session").workspaceId, {
        subjectType: table,
        subjectId: id,
        ...(asOf !== undefined ? { asOf } : {}),
        ...(cursor !== undefined ? { cursor } : {}),
      });
      return c.json(page);
    } catch (err) {
      if (err instanceof MemoryError) {
        if (err.code === "subject_not_found") return c.json({ error: "not_found" }, 404);
        if (err.code === "invalid_cursor" || err.code === "invalid_as_of") return c.json({ error: "invalid_request" }, 400);
      }
      return c.json({ error: "unavailable" }, 503);
    }
  });

  return app;
}
