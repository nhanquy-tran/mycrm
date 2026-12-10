import type pg from "pg";
import type { AutonomyLevel } from "@mycrm/shared";
import { entitlements, type Entitlements, type Plan } from "../plans";

export const maxLevelFor = (limits: Entitlements): AutonomyLevel => (limits.allowDoSilently ? "do_silently" : "do_and_tell");

export async function lowerStoredLevels(
  client: Pick<pg.PoolClient, "query">,
  workspaceId: string,
  plan: Plan,
): Promise<number> {
  if (maxLevelFor(entitlements(plan)) === "do_silently") return 0;
  const result = await client.query(
    `update autonomy_settings set level = 'do_and_tell', updated_by = null, updated_at = now()
      where workspace_id = $1 and level = 'do_silently'`,
    [workspaceId],
  );
  return result.rowCount ?? 0;
}
