import type { CallRecorder } from "../router/types.ts";
import type { InWorkspace } from "./types.ts";

export function createSpendRecorder(opts: { inWorkspace: InWorkspace }): CallRecorder {
  void opts;
  throw new Error("not implemented");
}
