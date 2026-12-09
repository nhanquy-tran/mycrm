import type pg from "pg";
import type { AiRouter } from "@mycrm/ai";
import type { AskAnswerView } from "@mycrm/shared";

export type AskDeps = { pool: pg.Pool; ai: AiRouter };
export type AskInput = { workspaceId: string; userId: string; question: string };

export class AskError extends Error {
  constructor(readonly code: "ask_not_allowed" | "ask_unavailable") {
    super(code);
  }
}

export async function answerQuestion(_deps: AskDeps, _input: AskInput): Promise<AskAnswerView> {
  void [_deps, _input];
  throw new Error("not implemented");
}
