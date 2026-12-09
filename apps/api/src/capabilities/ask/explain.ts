import type { ExplainTotalView } from "@mycrm/shared";
import type { AskDeps } from "./answer";

export type ExplainInput = { workspaceId: string; userId: string; stageId: string | null };

export async function explainTotal(deps: AskDeps, input: ExplainInput): Promise<ExplainTotalView> {
  void deps;
  void input;
  throw new Error("not implemented");
}
