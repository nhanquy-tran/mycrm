import type { CallRecorder } from "../router/index.ts";
import type { InWorkspace } from "../cost/index.ts";

export function createEgressRecorder(_opts: { inWorkspace: InWorkspace }): CallRecorder {
  return {
    start: () => Promise.reject(new Error("not implemented")),
    finish: () => Promise.reject(new Error("not implemented")),
  };
}
