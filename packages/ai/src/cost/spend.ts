import type { CallRecorder } from "../router/index.ts";
import type { InWorkspace } from "./types.ts";

export function createSpendRecorder(opts: { inWorkspace: InWorkspace }): CallRecorder {
  return {
    async start() {},
    async finish(call, outcome) {
      const cost = outcome.costMicroUsd;
      if (typeof cost !== "number" || !(cost > 0)) return;
      const actor = call.actor === "system" ? { kind: "system" as const, id: null } : { kind: "person" as const, id: call.actor };
      await opts.inWorkspace(
        call.workspaceId,
        (client) =>
          client.query(
            `insert into ai_spend_months (workspace_id, month, spent_micro_usd, calls)
             values ($1, date_trunc('month', now() at time zone 'utc')::date, $2, 1)
             on conflict (workspace_id, month) do update
             set spent_micro_usd = ai_spend_months.spent_micro_usd + excluded.spent_micro_usd,
                 calls = ai_spend_months.calls + 1`,
            [call.workspaceId, Math.round(cost)],
          ),
        actor,
      );
    },
  };
}
