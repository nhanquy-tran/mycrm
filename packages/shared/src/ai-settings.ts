export type AiProviderKind = "anthropic" | "openai-compatible" | "ollama";

export type AiProviderSettingView =
  | { kind: "platform" }
  | {
      kind: AiProviderKind;
      baseUrl: string | null;
      models: { small: string | null; mid: string | null; large: string | null };
      keySet: boolean;
      updatedAt: string;
    };

export type AiProviderSettingInput = {
  kind: AiProviderKind;
  baseUrl?: string;
  models?: { small: string; mid: string; large: string };
  apiKey?: string;
};
