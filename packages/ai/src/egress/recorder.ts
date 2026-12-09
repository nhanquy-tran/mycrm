import type { CallRecorder } from "../router/index.ts";
import type { InWorkspace } from "../cost/index.ts";

type Actor = { kind: "person" | "system"; id: string | null };

function actorOf(call: { actor: string }): Actor {
  return call.actor === "system" ? { kind: "system", id: null } : { kind: "person", id: call.actor };
}

export function createEgressRecorder(opts: { inWorkspace: InWorkspace }): CallRecorder {
  return {
    async start(call) {
      const actor = actorOf(call);
      await opts.inWorkspace(
        call.workspaceId,
        (client) =>
          client.query(
            `insert into ai_egress_log (workspace_id, call_id, task, purpose, autonomy_class, data_classes, provider,
               endpoint_host, model, tier_requested, tier_used, actor_kind, actor_user_id)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
            [
              call.workspaceId, call.callId, call.task, call.purpose, call.autonomy, call.dataClasses,
              call.provider, call.host, call.model, call.tierAsked, call.tierUsed, actor.kind, actor.id,
            ],
          ),
        actor,
      );
    },
    async finish(call, outcome) {
      const actor = actorOf(call);
      const errorCode = outcome.result === "ok" ? null : outcome.result;
      const refused = outcome.result === "refused_injection";
      const dbOutcome = refused
        ? "invalid_output"
        : outcome.result === "ok" || outcome.result === "provider_error" || outcome.result === "invalid_output"
          ? outcome.result
          : "record_failed";
      await opts.inWorkspace(
        call.workspaceId,
        (client) =>
          client.query(
            `update ai_egress_log
             set outcome = $3, error_code = $4, finished_at = $5, input_tokens = $6, output_tokens = $7,
                 cache_read_tokens = $8, cache_write_tokens = $9, cost_micro_usd = $10,
                 refusal_reason = $11
             where call_id = $1 and workspace_id = $2 and outcome = 'started'`,
            [
              call.callId, call.workspaceId, dbOutcome, errorCode, outcome.finishedAt,
              outcome.usage?.inputTokens ?? null, outcome.usage?.outputTokens ?? null,
              outcome.usage?.cacheReadTokens ?? null, outcome.usage?.cacheWriteTokens ?? null,
              outcome.costMicroUsd === null ? null : Math.round(outcome.costMicroUsd),
              refused ? "injection" : null,
            ],
          ),
        actor,
      );
    },
  };
}
