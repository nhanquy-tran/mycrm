export type GuardResult = { blocked: true; reason: "colleagues" | "invalid_address" } | { blocked: false };

export function colleagueGuard(_addressesA: string[], _addressesB: string[]): GuardResult {
  throw new Error("not implemented");
}
