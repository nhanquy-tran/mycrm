import type { LookupAddress, LookupOptions } from "node:dns";

export type GuardedLookup = (
  hostname: string,
  options: LookupOptions,
  cb: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
) => void;

export interface EndpointDeps { lookup?: GuardedLookup }

export function checkEndpoint(
  _url: string,
  _env: Record<string, string | undefined>,
  _deps?: EndpointDeps,
): Promise<void> {
  return Promise.reject(new Error("not implemented"));
}

export function createGuardedFetch(
  _env: Record<string, string | undefined>,
  _deps?: EndpointDeps,
): typeof globalThis.fetch {
  return () => Promise.reject(new Error("not implemented"));
}
