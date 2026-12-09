import { Hono } from "hono";
import type { AppEnv } from "../../app";
import type { AskDeps } from "./answer";

export function askRoutes(_deps: AskDeps): Hono<AppEnv> {
  void _deps;
  throw new Error("not implemented");
}
