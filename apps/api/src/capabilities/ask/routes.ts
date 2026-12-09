import { Hono } from "hono";
import type { AppEnv } from "../../app";
import { answerQuestion, AskError, type AskDeps } from "./answer";

const MAX_QUESTION = 500;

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

  return app;
}
