import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createFakeProvider } from "../router/fake-provider.ts";
import { createAiRouter } from "../router/run.ts";
import { allowAll } from "../router/test-support.ts";
import { fixtureFor, summarizeDeal } from "../router/test-tasks.ts";
import { createBudgetGate } from "./gate.ts";
import { createSpendRecorder } from "./spend.ts";
import type { InWorkspace } from "./types.ts";

const down: InWorkspace = () => Promise.reject(new Error("store down"));

describe("cost gate and recorder (no database)", () => {
  it("AIR-35 gate and recorder store errors fail closed", async () => {
    const workspaceId = randomUUID();
    const input = { dealName: "Acme" };
    const fixtures = { [summarizeDeal.name]: [fixtureFor(summarizeDeal, "large", input, '{"summary":"ok"}')] };

    // the gate cannot read: budget_unavailable and no provider request
    const gateProvider = createFakeProvider({ fixtures });
    const gated = createAiRouter({
      resolveProvider: () => Promise.resolve(gateProvider),
      budgetGate: createBudgetGate({ inWorkspace: down, defaultCapMicroUsd: 25_000_000 }),
      recorders: [],
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const first = await gated.run(summarizeDeal, input, { workspaceId });
    expect(first).toMatchObject({ ok: false, error: "budget_unavailable" });
    expect(gateProvider.requests).toHaveLength(0);

    // the spend cannot be written: record_failed and no output
    const recProvider = createFakeProvider({ fixtures });
    // the fake provider reports cost 0, which adds nothing; price the call so the recorder must write
    const priced = { ...recProvider, complete: async (r: Parameters<typeof recProvider.complete>[0]) => ({ ...(await recProvider.complete(r)), costMicroUsd: 1500 }) };
    const recorded = createAiRouter({
      resolveProvider: () => Promise.resolve(priced),
      budgetGate: allowAll,
      recorders: [createSpendRecorder({ inWorkspace: down })],
    });
    const second = await recorded.run(summarizeDeal, input, { workspaceId });
    expect(second).toMatchObject({ ok: false, error: "record_failed" });
    expect(second).not.toHaveProperty("output");
  });
});
