import { Hono } from "hono";
import type { AppEnv } from "../../app";
import { answerQuestion, AskError, type AskDeps } from "./answer";

import { explainTotal, StageNotFoundError } from "./explain";

const MAX_QUESTION = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function askRoutes(deps: AskDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.post("/ask", async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const raw = typeof body === "object" && body !== null ? (body as { question?: unknown }).question : undefined;
    const question = typeof raw === "string" ? raw.trim() : "";
    if (question === "" || question.length > MAX_QUESTION) return c.json({ error: "invalid_question" }, 400);

    const session = c.get("session");
    try {
      const view = await answerQuestion(deps, { workspaceId: session.workspaceId, userId: session.userId, question });
      return c.json(view);
    } catch (err) {
      if (err instanceof AskError && err.code === "ask_not_allowed") return c.json({ error: "ask_not_allowed" }, 403);
      return c.json({ error: "ask_unavailable" }, 503);
    }
  });

  app.post("/ask/explain-total", async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    if (typeof body !== "object" || body === null || Array.isArray(body)) return c.json({ error: "invalid_scope" }, 400);
    const raw = (body as { stageId?: unknown }).stageId;
    if (raw !== undefined && (typeof raw !== "string" || !UUID.test(raw))) return c.json({ error: "invalid_scope" }, 400);

    const session = c.get("session");
    try {
      const view = await explainTotal(deps, { workspaceId: session.workspaceId, userId: session.userId, stageId: raw ?? null });
      return c.json(view);
    } catch (err) {
      if (err instanceof StageNotFoundError) return c.json({ error: "stage_not_found" }, 404);
      if (err instanceof AskError && err.code === "ask_not_allowed") return c.json({ error: "ask_not_allowed" }, 403);
      return c.json({ error: "ask_unavailable" }, 503);
    }
  });

  return app;
}
