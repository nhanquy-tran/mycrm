import type { AskApi } from "./api";

export function AskPage({ ask }: { ask: AskApi }): never {
  void ask;
  throw new Error("not implemented");
}
