import type pg from "pg";
import type { FirstValueContactView, FirstValueDealView } from "@mycrm/shared";

export function listFirstValue(
  _client: Pick<pg.PoolClient, "query">,
): Promise<{ deals: FirstValueDealView[]; contacts: FirstValueContactView[] }> {
  return Promise.reject(new Error("not implemented"));
}
