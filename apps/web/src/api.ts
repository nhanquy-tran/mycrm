import type { MeResponse } from "@mycrm/shared";

export type MeResult = { kind: "ok"; me: MeResponse } | { kind: "unauthenticated" } | { kind: "error" };

export type ApiClient = {
  me: () => Promise<MeResult>;
  signOut: () => Promise<boolean>;
};

export function createApiClient(_fetchFn: typeof fetch = fetch): ApiClient {
  throw new Error("not implemented");
}
