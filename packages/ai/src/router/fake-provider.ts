import { createHash } from "node:crypto";
import type { Fixture, ModelProvider, Tier } from "./types.ts";

export type FakeFailure = "error" | "timeout" | "bad_json";

export interface FakeRequest { task: string; model: string; system: string; user: string; delimiter?: string }

export function fixtureKey(parts: FakeRequest): string {
  const fix = (s: string) => (parts.delimiter ? s.split(parts.delimiter).join("DELIM") : s);
  const canonical = JSON.stringify({
    task: parts.task,
    model: parts.model,
    system: fix(parts.system),
    user: fix(parts.user),
  });
  return createHash("sha256").update(canonical).digest("hex");
}

const noUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

export function createFakeProvider(opts: {
  fixtures: Record<string, Fixture[]>;
  failures?: Record<string, FakeFailure>;
}): ModelProvider & { requests: FakeRequest[] } {
  const models: Record<Tier, string> = { small: "fake-small", mid: "fake-mid", large: "fake-large" };
  const requests: FakeRequest[] = [];
  return {
    id: "fake",
    host: "fake.invalid",
    requests,
    modelFor: (tier) => models[tier],
    complete: async (req) => {
      const parts: FakeRequest = {
        task: req.task,
        model: req.model,
        system: req.system,
        user: req.user,
        ...(req.delimiter ? { delimiter: req.delimiter } : {}),
      };
      requests.push(parts);
      const failure = opts.failures?.[req.task];
      if (failure === "error") throw new Error("fake provider error");
      if (failure === "timeout") {
        await new Promise<never>((_, reject) => {
          if (req.signal.aborted) reject(new Error("aborted"));
          req.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        });
      }
      if (failure === "bad_json") return { text: "not json {", model: req.model, usage: noUsage, costMicroUsd: null };
      const key = fixtureKey(parts);
      const hit = opts.fixtures[req.task]?.find((f) => f.key === key);
      if (!hit) throw new Error(`no fixture for task ${req.task}: key ${key}`);
      return { text: hit.text, model: req.model, usage: hit.usage, costMicroUsd: 0 };
    },
  };
}
