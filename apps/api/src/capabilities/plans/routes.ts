import { Hono } from "hono";
import type { AppEnv } from "../../app";
import type { AiUsageDeps } from "../ai-usage";

export function planRoutes(_deps: AiUsageDeps): Hono<AppEnv> {
  throw new Error("not implemented");
}
