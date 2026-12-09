/* eslint-disable @typescript-eslint/no-unused-vars -- stub until implemented */
import type { Fixture, ModelProvider, Tier } from "./types.ts";

export type FakeFailure = "error" | "timeout" | "bad_json";

export interface FakeRequest { task: string; model: string; system: string; user: string }

export function fixtureKey(_parts: FakeRequest): string {
  throw new Error("not implemented");
}

export function createFakeProvider(_opts: {
  fixtures: Record<string, Fixture[]>;
  failures?: Record<string, FakeFailure>;
}): ModelProvider & { requests: FakeRequest[] } {
  const models: Record<Tier, string> = { small: "fake-small", mid: "fake-mid", large: "fake-large" };
  return {
    id: "fake",
    host: "fake.invalid",
    requests: [],
    modelFor: (tier) => models[tier],
    complete: () => Promise.reject(new Error("not implemented")),
  };
}
