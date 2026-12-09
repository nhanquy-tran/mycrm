export type GuardResult = { blocked: true; reason: "colleagues" | "invalid_address" } | { blocked: false };

function normalise(address: string): { address: string; domain: string } | null {
  if (typeof address !== "string") return null;
  const a = address.trim().toLowerCase();
  const parts = a.split("@");
  const [local, domain] = parts;
  if (parts.length !== 2 || !local || !domain) return null;
  return { address: a, domain };
}

function normaliseAll(addresses: string[]): { address: string; domain: string }[] | null {
  const result: { address: string; domain: string }[] = [];
  for (const address of addresses) {
    const n = normalise(address);
    if (!n) return null;
    result.push(n);
  }
  return result;
}

export function colleagueGuard(addressesA: string[], addressesB: string[]): GuardResult {
  const a = normaliseAll(addressesA);
  const b = normaliseAll(addressesB);
  if (!a || !b) return { blocked: true, reason: "invalid_address" };
  if (a.length === 0 || b.length === 0) return { blocked: false };

  const addressesOfA = new Set(a.map((x) => x.address));
  if (b.some((x) => addressesOfA.has(x.address))) return { blocked: false };

  const domainsOfA = new Set(a.map((x) => x.domain));
  return b.some((x) => domainsOfA.has(x.domain)) ? { blocked: true, reason: "colleagues" } : { blocked: false };
}
