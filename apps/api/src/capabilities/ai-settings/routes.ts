import { Hono } from "hono";
import type { AppEnv } from "../../app";
import type { AiSettingsDeps } from "./index";

export function aiSettingsRoutes(_deps: AiSettingsDeps): Hono<AppEnv> {
  throw new Error("not implemented");
}
