import type { ModelProvider, Tier } from "../router/index.ts";

export interface OpenAiCompatibleOptions {
  baseUrl: string;
  apiKey?: string;
  models: Record<Tier, string>;
  fetch: typeof globalThis.fetch;
  id?: string;
  timeoutMs?: number;
}

export interface OllamaOptions {
  models: Record<Tier, string>;
  fetch: typeof globalThis.fetch;
  baseUrl?: string;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
}

export function createOpenAiCompatibleProvider(_opts: OpenAiCompatibleOptions): ModelProvider {
  throw new Error("not implemented");
}

export function createOllamaProvider(_opts: OllamaOptions): ModelProvider {
  throw new Error("not implemented");
}
