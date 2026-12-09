import { readFileSync } from "node:fs";
import type { PriceTable } from "./prices.ts";

export function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8")) as unknown;
}

export interface Seen { url: string; method: string | undefined; headers: Record<string, string>; body: Record<string, unknown> }

export function stubFetch(body: unknown, status = 200) {
  const seen: Seen[] = [];
  const fn: typeof globalThis.fetch = (input, init) => {
    seen.push({
      url: typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      method: init?.method,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<string, unknown>,
    });
    return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
  };
  return { fn, seen };
}

export function messageBody(model: string, usage: Record<string, number>, text = "{}") {
  return { id: "msg_x", type: "message", role: "assistant", model, content: [{ type: "text", text }], stop_reason: "end_turn", usage };
}

export const testPrices: PriceTable = {
  "claude-haiku-5-5": {
    input: 1, output: 5, cacheWrite: 1.25, cacheRead: 0.1,
    longPrompt: { thresholdTokens: 1000, input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.2 },
  },
  "claude-sonnet-5-5": { input: 3, output: 15, cacheWrite: 3.75, cacheRead: 0.3 },
  "claude-opus-5-5": { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
};

export function req(over: Partial<{ tier: "small" | "mid" | "large"; system: string; user: string; signal: AbortSignal }> = {}) {
  const tier = over.tier ?? "small";
  return {
    task: "t", tier, model: "ignored", system: over.system ?? "S", user: over.user ?? "<data>x</data>",
    maxOutputTokens: 100, signal: over.signal ?? new AbortController().signal,
  };
}
