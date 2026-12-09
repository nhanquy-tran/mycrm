import type { ApiClient } from "./api";

export type RootProps = { api?: ApiClient; navigate?: (path: string) => void };

export function Root(_props: RootProps): never {
  throw new Error("not implemented");
}
