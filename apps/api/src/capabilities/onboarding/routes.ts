import { Hono } from "hono";
import type { AiRouter } from "@mycrm/ai";
import type pg from "pg";
import type { AppEnv } from "../../app";
import { seedStagesEntry } from "../memory";
import { applyPipelineStages } from "../records";
import { requireRole, withWorkspace } from "../workspaces";
import { cleanStageNames, MAX_ANSWER, proposePipelineStages, QUESTIONS, type InterviewAnswer } from "./tasks";

export type OnboardingDeps = { pool: pg.Pool; ai: AiRouter; now?: () => Date };

const IDS: readonly string[] = QUESTIONS.map((q) => q.id);
const BASE = "/onboarding/pipeline-interview";

function cleanAnswers(body: unknown): InterviewAnswer[] | null {
  const list = (body as { answers?: unknown } | null)?.answers;
  if (!Array.isArray(list) || list.length > IDS.length) return null;
  const out: InterviewAnswer[] = [];
  for (const item of list) {
    const a = item as { questionId?: unknown; text?: unknown } | null;
    if (!a || typeof a.questionId !== "string" || typeof a.text !== "string" || !IDS.includes(a.questionId)) return null;
    const text = a.text.trim();
    if (text.length > MAX_ANSWER) return null;
    if (text !== "") out.push({ questionId: a.questionId, text });
  }
  return out.length > 0 ? out : null;
}

export function onboardingRoutes(deps: OnboardingDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get(BASE, (c) => c.json({ questions: QUESTIONS }));

  app.post(`${BASE}/propose`, async (c) => {
    const answers = cleanAnswers(await c.req.json().catch(() => null));
    if (!answers) return c.json({ error: "answers_required" }, 400);
    const result = await deps.ai
      .run(proposePipelineStages, { answers }, { workspaceId: c.get("session").workspaceId })
      .catch(() => null);
    if (result?.ok) return c.json({ stages: result.output.stages });
    if (result?.error === "cap_reached") return c.json({ error: "cap_reached" }, 503);
    return c.json({ error: "unavailable" }, 503);
  });

  app.post(`${BASE}/apply`, requireRole("admin"), async (c) => {
    const body = (await c.req.json().catch(() => null)) as { stages?: unknown } | null;
    const names = cleanStageNames(body?.stages, 2, 10);
    if (!names) return c.json({ error: "invalid_stages" }, 400);
    const session = c.get("session");
    try {
      const result = await withWorkspace(
        deps.pool,
        session.workspaceId,
        async (client) => {
          const applied = await applyPipelineStages(client, names);
          if (applied.ok) await seedStagesEntry(client, names);
          return applied;
        },
        { kind: "person", id: session.userId },
      );
      if (!result.ok) return c.json({ error: "stages_exist" }, 409);
      return c.json({ stages: result.stages }, 201);
    } catch (err) {
      if ((err as { code?: string }).code === "23505") return c.json({ error: "conflict" }, 409);
      return c.json({ error: "unavailable" }, 503);
    }
  });

  return app;
}
