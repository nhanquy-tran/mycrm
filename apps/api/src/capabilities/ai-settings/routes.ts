import { Hono } from "hono";
import { deleteAiProviderSetting, readAiProviderSetting, saveAiProviderSetting, SettingsError } from "@mycrm/ai";
import type { AiProviderSettingInput } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { requireRole } from "../workspaces";
import type { AiSettingsDeps } from "./index";

export function aiSettingsRoutes(deps: AiSettingsDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/settings/ai-provider", requireRole("admin"), async (c) => {
    try {
      return c.json(await readAiProviderSetting(deps, c.get("session").workspaceId));
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  app.put("/settings/ai-provider", requireRole("admin"), async (c) => {
    const body = (await c.req.json().catch(() => null)) as AiProviderSettingInput | null;
    if (!body || typeof body !== "object") return c.json({ error: "invalid_request" }, 400);
    const session = c.get("session");
    try {
      return c.json(
        await saveAiProviderSetting(deps, session.workspaceId, body, { kind: "person", id: session.userId }),
      );
    } catch (err) {
      if (err instanceof SettingsError) return c.json({ error: err.code }, 400);
      return c.json({ error: "unavailable" }, 503);
    }
  });

  app.delete("/settings/ai-provider", requireRole("admin"), async (c) => {
    const session = c.get("session");
    try {
      await deleteAiProviderSetting(deps, session.workspaceId, { kind: "person", id: session.userId });
      return c.body(null, 204);
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  return app;
}
