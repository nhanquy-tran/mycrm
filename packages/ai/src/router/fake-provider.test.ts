import { describe, expect, it, vi } from "vitest";
import { createAiRouter } from "./run.ts";
import { createFakeProvider, fixtureKey } from "./fake-provider.ts";
import { classifyThread } from "./test-tasks.ts";
import { allowAll, memoryRecorder } from "./test-support.ts";

describe("AIR-07 fake provider", () => {
  it("AIR-07 a missing fixture names its key and no fetch happens", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const fake = createFakeProvider({ fixtures: {} });
    const ai = createAiRouter({
      resolveProvider: () => Promise.resolve(fake),
      budgetGate: allowAll,
      recorders: [memoryRecorder().recorder],
    });
    const input = { subject: "No fixture for this" };
    const result = await ai.run(classifyThread, input, { workspaceId: "ws-a" });
    expect(result).toMatchObject({ ok: false, error: "provider_error" });

    const key = fixtureKey({
      task: "classify-thread",
      model: fake.modelFor("small"),
      system: classifyThread.system,
      user: `<data>${classifyThread.render(input)}</data>`,
    });
    await expect(
      fake.complete({
        task: "classify-thread",
        model: fake.modelFor("small"),
        tier: "small",
        system: classifyThread.system,
        user: `<data>${classifyThread.render(input)}</data>`,
        maxOutputTokens: 100,
        signal: AbortSignal.timeout(1000),
      }),
    ).rejects.toThrow(key);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
