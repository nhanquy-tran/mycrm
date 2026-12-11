import {
  createAnthropicProvider,
  createOllamaProvider,
  createOpenAiCompatibleProvider,
  type ModelProvider,
  type Tier,
} from "@mycrm/ai";

export const EVAL_PROVIDERS = ["anthropic", "deepseek", "openai-compatible", "ollama"] as const;
export type EvalProviderId = (typeof EVAL_PROVIDERS)[number];

export type EvalProviderChoice = {
  id: EvalProviderId;
  /** env var holding the key; null for a provider that needs none */
  keyVar: string | null;
  make: (apiKey: string) => ModelProvider;
};

export type ChooseResult = { ok: true; choice: EvalProviderChoice } | { ok: false; message: string };

const DEEPSEEK_URL = "https://api.deepseek.com";
const DEEPSEEK_MODEL = "deepseek-chat";

const isProvider = (v: string): v is EvalProviderId => (EVAL_PROVIDERS as readonly string[]).includes(v);
const set = (v: string | undefined): v is string => typeof v === "string" && v.trim() !== "";
const allTiers = (model: string): Record<Tier, string> => ({ small: model, mid: model, large: model });

export function chooseEvalProvider(
  env: Record<string, string | undefined>,
  fetch: typeof globalThis.fetch = globalThis.fetch,
): ChooseResult {
  const id = env.EVAL_PROVIDER ?? "anthropic";
  if (!isProvider(id)) return { ok: false, message: `EVAL_PROVIDER must be ${EVAL_PROVIDERS.join(", ")}` };
  const model = env.EVAL_MODEL;
  const baseUrl = env.EVAL_BASE_URL;

  switch (id) {
    case "anthropic":
      return {
        ok: true,
        choice: { id, keyVar: "ANTHROPIC_API_KEY", make: (apiKey) => createAnthropicProvider({ apiKey, fetch }) },
      };
    case "deepseek":
      return {
        ok: true,
        choice: {
          id,
          keyVar: "DEEPSEEK_API_KEY",
          make: (apiKey) =>
            createOpenAiCompatibleProvider({
              id: "deepseek",
              baseUrl: set(baseUrl) ? baseUrl : DEEPSEEK_URL,
              apiKey,
              models: allTiers(set(model) ? model : DEEPSEEK_MODEL),
              fetch,
            }),
        },
      };
    case "openai-compatible":
      if (!set(baseUrl) || !set(model)) return { ok: false, message: "EVAL_PROVIDER=openai-compatible needs EVAL_BASE_URL and EVAL_MODEL" };
      return {
        ok: true,
        choice: {
          id,
          keyVar: "EVAL_API_KEY",
          make: (apiKey) => createOpenAiCompatibleProvider({ baseUrl, apiKey, models: allTiers(model), fetch }),
        },
      };
    case "ollama":
      if (!set(model)) return { ok: false, message: "EVAL_PROVIDER=ollama needs EVAL_MODEL" };
      return {
        ok: true,
        choice: {
          id,
          keyVar: null,
          make: () => createOllamaProvider({ models: allTiers(model), fetch, ...(set(baseUrl) ? { baseUrl } : {}) }),
        },
      };
  }
}
