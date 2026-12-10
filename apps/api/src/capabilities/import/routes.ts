import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type pg from "pg";
import type { AppEnv } from "../../app";
import { requireRole, withWorkspace } from "../workspaces";
import { applyBatch } from "./apply";
import { undoBatch } from "./undo";
import { ImportRefusal, previewImport, readPreview } from "./preview";
import type { ImportObject } from "./mapping";
import { readHubspotSyncStatus } from "./hubspot-status";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OBJECTS: readonly string[] = ["contacts", "companies", "deals"];
const TEMPLATES: readonly string[] = ["pipedrive", "hubspot"];
const MAX_BODY = 11 * 1024 * 1024;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function importRoutes(pool: pg.Pool): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.post(
    "/import/dry-run",
    bodyLimit({ maxSize: MAX_BODY, onError: (c) => c.json({ error: "too_large" }, 413) }),
    async (c) => {
      const body: unknown = await c.req.json().catch(() => null);
      const bad = () => c.json({ error: "invalid_request" }, 400);
      if (!isRecord(body)) return bad();
      const { object, csv, template, overrides } = body;
      if (typeof object !== "string" || !OBJECTS.includes(object) || typeof csv !== "string") return bad();
      if (template !== undefined && (typeof template !== "string" || !TEMPLATES.includes(template))) return bad();
      let parsedOverrides: Record<string, string> | undefined;
      if (overrides !== undefined) {
        if (!isRecord(overrides) || !Object.values(overrides).every((v) => typeof v === "string")) return bad();
        parsedOverrides = overrides as Record<string, string>;
      }
      const s = c.get("session");
      try {
        const result = await previewImport(pool, {
          workspaceId: s.workspaceId,
          userId: s.userId,
          object: object as ImportObject,
          csv,
          ...(template ? { template: template as "pipedrive" | "hubspot" } : {}),
          ...(parsedOverrides ? { overrides: parsedOverrides } : {}),
        });
        c.header("cache-control", "no-store");
        return c.json(result, 201);
      } catch (e) {
        if (e instanceof ImportRefusal) return c.json({ error: e.code }, e.status);
        return c.json({ error: "unavailable" }, 503);
      }
    },
  );

  app.get("/import/batches/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const s = c.get("session");
    try {
      const result = await withWorkspace(pool, s.workspaceId, (tx) => readPreview(tx, id, true));
      c.header("cache-control", "no-store");
      return c.json(result);
    } catch (e) {
      if (e instanceof ImportRefusal) return c.json({ error: e.code }, e.status);
      return c.json({ error: "unavailable" }, 503);
    }
  });

  app.post("/import/batches/:id/apply", requireRole("member"), async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const s = c.get("session");
    try {
      const result = await applyBatch(pool, { workspaceId: s.workspaceId, userId: s.userId, batchId: id });
      c.header("cache-control", "no-store");
      return c.json(result);
    } catch (e) {
      if (e instanceof ImportRefusal) return c.json({ error: e.code }, e.status);
      return c.json({ error: "unavailable" }, 503);
    }
  });

  app.post("/import/batches/:id/undo", requireRole("admin"), async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const s = c.get("session");
    try {
      const result = await undoBatch(pool, { workspaceId: s.workspaceId, userId: s.userId, batchId: id });
      c.header("cache-control", "no-store");
      return c.json(result);
    } catch (e) {
      if (e instanceof ImportRefusal) return c.json({ error: e.code }, e.status);
      return c.json({ error: "unavailable" }, 503);
    }
  });

  app.get("/import/hubspot-sync", requireRole("admin"), async (c) => {
    const s = c.get("session");
    try {
      const result = await withWorkspace(pool, s.workspaceId, (tx) => readHubspotSyncStatus(tx, s.workspaceId));
      c.header("cache-control", "no-store");
      return c.json(result);
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  return app;
}
