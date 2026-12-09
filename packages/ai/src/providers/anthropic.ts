import type { ModelProvider } from "../router/index.ts";
import type { PriceTable } from "./prices.ts";

export class ProviderError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = "ProviderError";
  }
}

export interface AnthropicOptions {
  apiKey: string;
  fetch: typeof globalThis.fetch;
  baseUrl?: string;
  timeoutMs?: number;
  prices?: PriceTable;
}

export function createAnthropicProvider(_opts: AnthropicOptions): ModelProvider {
  throw new Error("not implemented");
}
