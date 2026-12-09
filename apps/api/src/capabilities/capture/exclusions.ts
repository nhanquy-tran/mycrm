import { Hono } from "hono";
import type pg from "pg";
import type { ExclusionKind } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import type { ExclusionStore } from "./exclusion-store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS: readonly string[] = ["domain", "address", "label"];
const HOST = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parse(body: unknown): { kind: ExclusionKind; value: string } | null {
  if (typeof body !== "object" || body === null) return null;
  const { kind, value } = body as Record<string, unknown>;
  if (typeof kind !== "string" || !KINDS.includes(kind) || typeof value !== "string") return null;
  const v = value.trim();
  if (v.length < 1 || v.length > 254) return null;
  if (kind === "domain" && !HOST.test(v)) return null;
  if (kind === "address" && !EMAIL.test(v)) return null;
  return { kind: kind as ExclusionKind, value: v };
}

export function exclusionRoutes(pool: pg.Pool, store: ExclusionStore): Hono<AppEnv> {
  void pool;
  const app = new Hono<AppEnv>();
  const unavailable = () => Response.json({ error: "unavailable" }, { status: 503 });

  app.get("/capture/exclusions", async (c) => {
    try {
      return c.json(await store.listExclusions(c.get("session").workspaceId));
    } catch {
      return unavailable();
    }
  });

  app.post("/capture/exclusions", async (c) => {
    const input = parse(await c.req.json().catch(() => null));
    if (input === null) return c.json({ error: "invalid_request" }, 400);
    const s = c.get("session");
    try {
      return c.json(await store.addExclusion(s.workspaceId, s.userId, input), 201);
    } catch (e) {
      if ((e as { code?: string } | null)?.code === "23505") return c.json({ error: "conflict" }, 409);
      return unavailable();
    }
  });

  app.delete("/capture/exclusions/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const s = c.get("session");
    try {
      if (!(await store.removeExclusion(s.workspaceId, s.userId, id))) return c.json({ error: "not_found" }, 404);
      return c.body(null, 204);
    } catch {
      return unavailable();
    }
  });

  return app;
}
