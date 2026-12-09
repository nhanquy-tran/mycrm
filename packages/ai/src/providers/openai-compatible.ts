import type { ModelProvider, Tier, Usage } from "../router/index.ts";
import { ProviderError } from "./anthropic.ts";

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

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function count(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
}

export function createOpenAiCompatibleProvider(opts: OpenAiCompatibleOptions): ModelProvider {
  const baseUrl = opts.baseUrl.replace(/\/+$/, "");
  const timeoutMs = opts.timeoutMs ?? 60_000;
  let host: string;
  try {
    host = new URL(baseUrl).host;
  } catch {
    throw new Error("baseUrl is not a valid URL");
  }

  return {
    id: opts.id ?? "openai-compatible",
    host,
    modelFor: (tier) => opts.models[tier],
    async complete(req) {
      const signal = AbortSignal.any([req.signal, AbortSignal.timeout(timeoutMs)]);
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (opts.apiKey) headers["authorization"] = `Bearer ${opts.apiKey}`;
      let res: Response;
      try {
        res = await opts.fetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: opts.models[req.tier],
            max_tokens: req.maxOutputTokens,
            messages: [
              { role: "system", content: req.system },
              { role: "user", content: req.user },
            ],
          }),
          signal,
          redirect: "manual",
        });
      } catch (e) {
        if (e instanceof ProviderError) throw e;
        throw new ProviderError(signal.aborted ? "timeout" : "http_0");
      }
      if (!res.ok) throw new ProviderError(`http_${res.status}`);

      let body: unknown;
      try {
        body = await res.json();
      } catch {
        throw new ProviderError(signal.aborted ? "timeout" : "bad_response");
      }
      const choice = isRecord(body) && Array.isArray(body["choices"]) ? body["choices"][0] : undefined;
      if (!isRecord(choice) || !isRecord(choice["message"])) throw new ProviderError("bad_response");
      const finish = choice["finish_reason"];
      if (finish === "length") throw new ProviderError("length");
      if (finish === "content_filter") throw new ProviderError("content_filter");
      const content = choice["message"]["content"];
      if (finish !== "stop" || typeof content !== "string") throw new ProviderError("bad_response");

      const u = isRecord(body) && isRecord(body["usage"]) ? body["usage"] : {};
      const usage: Usage = {
        inputTokens: count(u["prompt_tokens"]),
        outputTokens: count(u["completion_tokens"]),
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      };
      const model = isRecord(body) && typeof body["model"] === "string" ? body["model"] : opts.models[req.tier];
      return { text: content, model, usage, costMicroUsd: null };
    },
  };
}

export function createOllamaProvider(opts: OllamaOptions): ModelProvider {
  return createOpenAiCompatibleProvider({
    baseUrl: opts.baseUrl ?? "http://localhost:11434/v1",
    models: opts.models,
    fetch: opts.fetch,
    id: "ollama",
    ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
  });
}
