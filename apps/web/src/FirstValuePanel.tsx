import type { FirstValueApi } from "./api";

export function FirstValuePanel({ client }: { client: FirstValueApi }): never {
  void client;
  throw new Error("not implemented");
}
