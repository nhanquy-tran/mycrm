import { Hono } from "hono";
import type { AppEnv } from "../../app";
import type { AiUsageDeps } from "../ai-usage";
import { requireRole } from "../workspaces";
import { readPlanUsage } from "./usage";

export function planRoutes(deps: AiUsageDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.get("/plan", requireRole("member"), async (c) => {
    try {
      return c.json(await readPlanUsage(deps, c.get("session").workspaceId));
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });
  return app;
}
