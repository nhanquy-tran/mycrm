import { Hono } from "hono";
import { overallStatus, type HealthStatus } from "@mycrm/shared";

export type Deps = { dbReady: () => Promise<boolean> };

export function createApp(deps: Deps): Hono {
  const app = new Hono();
  app.get("/healthz", (c) => c.json({ status: "ok" }));
  app.get("/readyz", async (c) => {
    const checks: HealthStatus["checks"] = { db: (await deps.dbReady()) ? "ok" : "fail" };
    const body: HealthStatus = { status: overallStatus(checks), checks };
    return c.json(body, body.status === "ok" ? 200 : 503);
  });
  return app;
}
