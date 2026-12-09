import { createAnthropicProvider } from "./providers/index.ts";
import { createBudgetGate, createSpendRecorder, parseDefaultCap, type InWorkspace } from "./cost/index.ts";
import { createEgressRecorder } from "./egress/index.ts";
import { createAiRouter } from "./router/index.ts";
import type { AiRouter, ModelProvider } from "./router/index.ts";

export function createPlatformRouter(opts: {
  inWorkspace: InWorkspace;
  env: Record<string, string | undefined>;
  fetch: typeof globalThis.fetch;
}): AiRouter {
  const apiKey = opts.env.ANTHROPIC_API_KEY;
  const anthropic = apiKey ? createAnthropicProvider({ apiKey, fetch: opts.fetch }) : null;
  const spendRecorder = createSpendRecorder({ inWorkspace: opts.inWorkspace });
  return createAiRouter({
    resolveProvider: (): Promise<ModelProvider> =>
      anthropic ? Promise.resolve(anthropic) : Promise.reject(new Error("no_provider")),
    budgetGate: createBudgetGate({
      inWorkspace: opts.inWorkspace,
      defaultCapMicroUsd: parseDefaultCap(opts.env.AI_DEFAULT_MONTHLY_CAP_USD),
    }),
    recorders: [
      createEgressRecorder({ inWorkspace: opts.inWorkspace }),
      spendRecorder,
    ],
  });
}
