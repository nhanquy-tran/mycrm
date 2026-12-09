import { Hono } from "hono";
import { readUsage, setMonthlyCap } from "@mycrm/ai";
import type { AppEnv } from "../../app";
import { requireRole } from "../workspaces";
import type { AiUsageDeps } from "./index";

export function aiUsageRoutes(deps: AiUsageDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/ai/usage", requireRole("admin"), async (c) => {
    try {
      return c.json(await readUsage(deps, c.get("session").workspaceId));
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  app.put("/ai/budget", requireRole("admin"), async (c) => {
    const body = (await c.req.json().catch(() => null)) as { monthlyCapUsd?: unknown } | null;
    const cap = body?.monthlyCapUsd;
    if (typeof cap !== "number" || !Number.isFinite(cap) || cap < 1 || cap > 10000) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const session = c.get("session");
    try {
      await setMonthlyCap(deps, session.workspaceId, cap, { kind: "person", id: session.userId });
      return c.json(await readUsage(deps, session.workspaceId));
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  return app;
}
