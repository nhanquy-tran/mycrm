import { Hono } from "hono";
import type { Context } from "hono";
import type pg from "pg";
import type { AppEnv } from "../../app";
import { extractTranscriptFacts } from "../memory";
import { readTranscript } from "./read";
import {
  deleteTranscript,
  getTranscript,
  isUuid,
  listSegments,
  listTranscripts,
  parseCursor,
  storeTranscript,
  type MeetingDeps,
  type Scope,
} from "./store";

import { getSummary, summariseTranscript } from "./summary";

const MAX_BYTES = 5 * 1024 * 1024;

const invalid = (c: Context) => c.json({ error: "invalid_request" }, 400);
const unavailable = (c: Context) => c.json({ error: "unavailable" }, 503);
const notFound = (c: Context) => c.json({ error: "not_found" }, 404);

function intParam(raw: string | undefined, fallback: number, min: number, max: number): number | null {
  if (raw === undefined) return fallback;
  if (!/^-?\d+$/.test(raw)) return null;
  const n = Number(raw);
  return n >= min && n <= max ? n : null;
}

export function meetingRoutes(pool: pg.Pool, deps: MeetingDeps = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const store = deps.storeTranscript ?? storeTranscript;
  const remove = deps.deleteTranscript ?? deleteTranscript;
  const scopeOf = (c: Context<AppEnv>): Scope => {
    const s = c.get("session");
    return { workspaceId: s.workspaceId, userId: s.userId, role: s.role };
  };

  app.post("/transcripts", async (c) => {
    const q = c.req.query();
    const title = q.title === undefined ? "Untitled meeting" : q.title.trim();
    if (title.length < 1 || title.length > 200) return invalid(c);
    const calendarEventId = q.calendarEventId ?? null;
    const dealId = q.dealId ?? null;
    if ((calendarEventId !== null && !isUuid(calendarEventId)) || (dealId !== null && !isUuid(dealId))) return invalid(c);

    const declared = Number(c.req.header("content-length"));
    if (Number.isFinite(declared) && declared > MAX_BYTES) return c.json({ error: "file_too_large" }, 413);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const read = readTranscript({ bytes });
    if (!read.ok) return c.json({ error: read.error }, read.error === "file_too_large" ? 413 : 400);

    try {
      const stored = await store(pool, {
        ...scopeOf(c),
        title,
        format: read.format,
        skipped: read.skipped,
        segments: read.segments,
        calendarEventId,
        dealId,
      });
      return stored.ok ? c.json(stored.transcript, 201) : notFound(c);
    } catch {
      return unavailable(c);
    }
  });

  app.get("/transcripts", async (c) => {
    const limit = intParam(c.req.query("limit"), 50, 1, 100);
    const raw = c.req.query("cursor");
    const cursor = raw === undefined ? null : parseCursor(raw);
    const dealId = c.req.query("dealId") ?? null;
    if (limit === null || (raw !== undefined && !cursor) || (dealId !== null && !isUuid(dealId))) return invalid(c);
    try {
      return c.json(await listTranscripts(pool, scopeOf(c), { limit, cursor, dealId }));
    } catch {
      return unavailable(c);
    }
  });

  app.get("/transcripts/:id", async (c) => {
    try {
      const found = await getTranscript(pool, scopeOf(c), c.req.param("id"));
      return found ? c.json(found) : notFound(c);
    } catch {
      return unavailable(c);
    }
  });

  app.get("/transcripts/:id/segments", async (c) => {
    const after = intParam(c.req.query("after"), -1, -1, Number.MAX_SAFE_INTEGER);
    const limit = intParam(c.req.query("limit"), 500, 1, 1000);
    const id = c.req.param("id");
    if (!isUuid(id)) return notFound(c);
    if (after === null || limit === null) return invalid(c);
    try {
      const page = await listSegments(pool, scopeOf(c), id, { after, limit });
      return page ? c.json(page) : notFound(c);
    } catch {
      return unavailable(c);
    }
  });

  app.post("/transcripts/:id/summary", async (c) => {
    const id = c.req.param("id");
    if (!isUuid(id)) return notFound(c);
    if (!deps.ai) return unavailable(c);
    const scope = scopeOf(c);
    try {
      const result = await summariseTranscript(pool, deps.ai, { workspaceId: scope.workspaceId, transcriptId: id, userId: scope.userId, mode: "route" }, { report: (line) => console.warn(line) });
      if (result.status === "not_found") return notFound(c);
      if (result.status === "in_progress") return c.json({ error: "in_progress" }, 409);
      if (result.status === "unavailable") return unavailable(c);
      const view = await getSummary(pool, scope, id);
      return view ? c.json(view) : unavailable(c);
    } catch {
      return unavailable(c);
    }
  });

  app.post("/transcripts/:id/facts", async (c) => {
    const id = c.req.param("id");
    if (!isUuid(id)) return notFound(c);
    if (!deps.ai) return unavailable(c);
    const scope = scopeOf(c);
    try {
      const result = await extractTranscriptFacts(
        pool,
        deps.ai,
        { workspaceId: scope.workspaceId, transcriptId: id, userId: scope.userId },
        { report: (line) => console.warn(line) },
      );
      if (result.status === "not_found") return notFound(c);
      if (result.status === "skipped" && result.code === "not_admitted") return c.json({ error: "not_admitted" }, 403);
      return c.json(result);
    } catch {
      return unavailable(c);
    }
  });

  app.get("/transcripts/:id/summary", async (c) => {
    const id = c.req.param("id");
    if (!isUuid(id)) return notFound(c);
    try {
      const view = await getSummary(pool, scopeOf(c), id);
      return view ? c.json(view) : notFound(c);
    } catch {
      return unavailable(c);
    }
  });

  app.delete("/transcripts/:id", async (c) => {
    try {
      const result = await remove(pool, scopeOf(c), c.req.param("id"));
      if (result === "deleted") return c.body(null, 204);
      return result === "forbidden" ? c.json({ error: "forbidden" }, 403) : notFound(c);
    } catch {
      return unavailable(c);
    }
  });

  return app;
}
