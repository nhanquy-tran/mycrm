import type { ModelProvider, Tier, Usage } from "../router/index.ts";
import { ANTHROPIC_PRICES, modelForTier, priceCall, type PriceTable } from "./prices.ts";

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

const EFFORT: Record<Tier, string> = { small: "low", mid: "medium", large: "high" };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function count(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
}

export function createAnthropicProvider(opts: AnthropicOptions): ModelProvider {
  if (!opts.apiKey) throw new Error("ANTHROPIC_API_KEY is required");
  const baseUrl = opts.baseUrl ?? "https://api.anthropic.com";
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const prices = opts.prices ?? ANTHROPIC_PRICES;

  return {
    id: "anthropic",
    host: "api.anthropic.com",
    modelFor: modelForTier,
    async complete(req) {
      const signal = AbortSignal.any([req.signal, AbortSignal.timeout(timeoutMs)]);
      let res: Response;
      try {
        res = await opts.fetch(`${baseUrl}/v1/messages`, {
          method: "POST",
          headers: {
            "x-api-key": opts.apiKey,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            model: modelForTier(req.tier),
            max_tokens: req.maxOutputTokens,
            system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
            messages: [{ role: "user", content: req.user }],
            output_config: { effort: EFFORT[req.tier] },
          }),
          signal,
        });
      } catch {
        throw new ProviderError(signal.aborted ? "timeout" : "http_0");
      }
      if (!res.ok) throw new ProviderError(`http_${res.status}`);

      let body: unknown;
      try {
        body = await res.json();
      } catch {
        throw new ProviderError(signal.aborted ? "timeout" : "bad_response");
      }
      if (!isRecord(body) || !Array.isArray(body["content"]) || !isRecord(body["usage"])) {
        throw new ProviderError("bad_response");
      }
      const stop = body["stop_reason"];
      if (stop === "refusal") throw new ProviderError("refusal");
      if (stop === "max_tokens") throw new ProviderError("max_tokens");
      if (stop !== "end_turn") throw new ProviderError("bad_response");

      const text = body["content"]
        .filter((b): b is Record<string, unknown> => isRecord(b) && b["type"] === "text")
        .map((b) => (typeof b["text"] === "string" ? b["text"] : ""))
        .join("");
      const u = body["usage"];
      const usage: Usage = {
        inputTokens: count(u["input_tokens"]),
        outputTokens: count(u["output_tokens"]),
        cacheReadTokens: count(u["cache_read_input_tokens"]),
        cacheWriteTokens: count(u["cache_creation_input_tokens"]),
      };
      const model = typeof body["model"] === "string" ? body["model"] : modelForTier(req.tier);
      return { text, model, usage, costMicroUsd: priceCall(prices, model, req.tier, usage) };
    },
  };
}
