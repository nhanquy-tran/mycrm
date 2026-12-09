import { createAnthropicProvider, createWorkspaceResolver } from "./providers/index.ts";
import { createBudgetGate, createSpendRecorder, parseDefaultCap, type InWorkspace } from "./cost/index.ts";
import { createEgressRecorder } from "./egress/index.ts";
import { createAiRouter } from "./router/index.ts";
import type { AiRouter, ModelProvider } from "./router/index.ts";

// Used when the platform has no Anthropic key: workspaces without their own setting fail closed.
const noPlatformProvider: ModelProvider = {
  id: "anthropic",
  host: "api.anthropic.com",
  modelFor: () => "",
  complete: () => Promise.reject(new Error("no_provider")),
};

export function createPlatformRouter(opts: {
  inWorkspace: InWorkspace;
  env: Record<string, string | undefined>;
  fetch: typeof globalThis.fetch;
  encryptionKey: Buffer;
}): AiRouter {
  const apiKey = opts.env.ANTHROPIC_API_KEY;
  const anthropic = apiKey ? createAnthropicProvider({ apiKey, fetch: opts.fetch }) : null;
  const spendRecorder = createSpendRecorder({ inWorkspace: opts.inWorkspace });
  return createAiRouter({
    resolveProvider: createWorkspaceResolver({
      inWorkspace: opts.inWorkspace,
      encryptionKey: opts.encryptionKey,
      env: opts.env,
      platform: anthropic ?? noPlatformProvider,
    }),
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
