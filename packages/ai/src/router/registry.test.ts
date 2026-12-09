import { describe, expect, it } from "vitest";
import { createAiRouter } from "./run.ts";
import { createFakeProvider } from "./fake-provider.ts";
import { defineTask, listTasks } from "./registry.ts";
import * as v from "./validate.ts";
import { classifyThread } from "./test-tasks.ts";
import { allowAll, memoryRecorder } from "./test-support.ts";

describe("AIR-01 task registry", () => {
  it("AIR-01 duplicate or incomplete task declarations are rejected", () => {
    expect(() => defineTask({ ...classifyThread })).toThrow();
    expect(() =>
      defineTask({
        ...classifyThread,
        name: "classify-incomplete",
        egress: { dataClasses: [], purpose: "Label an email thread" },
      }),
    ).toThrow();
    expect(listTasks().filter((n) => n === "classify-thread")).toHaveLength(1);
    expect(listTasks()).not.toContain("classify-incomplete");
    expect(v.string()).toBeTypeOf("function");
  });

  it("AIR-01 an unknown task returns an error without a provider call", async () => {
    const provider = createFakeProvider({ fixtures: {} });
    const ai = createAiRouter({
      resolveProvider: () => Promise.resolve(provider),
      budgetGate: allowAll,
      recorders: [memoryRecorder().recorder],
    });
    const result = await ai.run("no-such-task", {}, { workspaceId: "ws-a" });
    expect(result).toMatchObject({ ok: false, error: "unknown_task" });
    expect(provider.requests).toHaveLength(0);
  });
});
