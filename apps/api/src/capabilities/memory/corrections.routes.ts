import { Hono } from "hono";
import type pg from "pg";
import type { AppEnv } from "../../app";
import { requireRole } from "../workspaces";
import { MemoryError, pgMemoryStore, type MemoryStore } from "./store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_OBJECT = 1000;

export function factCorrectionRoutes(pool: pg.Pool, store: MemoryStore = pgMemoryStore(pool)): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const refusal = (err: unknown): { body: { error: string }; status: 404 | 409 | 503 } => {
    if (err instanceof MemoryError) {
      if (err.code === "fact_not_found" || err.code === "subject_not_found") {
        return { body: { error: "fact_not_found" }, status: 404 };
      }
      if (err.code === "fact_not_active") return { body: { error: "fact_not_active" }, status: 409 };
      if (err.code === "conflict" || err.code === "valid_from_before_current") {
        return { body: { error: "conflict" }, status: 409 };
      }
    }
    return { body: { error: "unavailable" }, status: 503 };
  };

  app.post("/facts/:id/correct", requireRole("member"), async (c) => {
    c.header("cache-control", "no-store");
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "fact_not_found" }, 404);
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid_fact" }, 400);
    }
    const raw = (body as { object?: unknown } | null)?.object;
    const object = typeof raw === "string" ? raw.trim() : "";
    if (!object || object.length > MAX_OBJECT) return c.json({ error: "invalid_fact" }, 400);
    const s = c.get("session");
    try {
      return c.json(await store.correctFact(s.workspaceId, id, object, { kind: "person", id: s.userId }));
    } catch (err) {
      const r = refusal(err);
      return c.json(r.body, r.status);
    }
  });

  app.post("/facts/:id/retire", requireRole("member"), async (c) => {
    c.header("cache-control", "no-store");
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "fact_not_found" }, 404);
    const s = c.get("session");
    try {
      return c.json({ fact: await store.retireFact(s.workspaceId, id, { kind: "person", id: s.userId }) });
    } catch (err) {
      const r = refusal(err);
      return c.json(r.body, r.status);
    }
  });

  return app;
}
