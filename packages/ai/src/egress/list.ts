import type { AiEgressRowView } from "@mycrm/shared";
import type { InWorkspace } from "../cost/index.ts";

export type EgressQuery = {
  from?: string | undefined;
  to?: string | undefined;
  task?: string | undefined;
  limit?: number | undefined;
  before?: string | undefined;
};

type Row = {
  id: string; call_id: string; task: string; purpose: string; autonomy_class: string; data_classes: string[];
  provider: string; endpoint_host: string; model: string; tier_requested: AiEgressRowView["tierRequested"];
  tier_used: AiEgressRowView["tierUsed"]; actor_kind: AiEgressRowView["actorKind"]; actor_user_id: string | null;
  started_at: Date; finished_at: Date | null; outcome: AiEgressRowView["outcome"]; error_code: string | null;
  input_tokens: number | null; output_tokens: number | null; cache_read_tokens: number | null;
  cache_write_tokens: number | null; cost_micro_usd: string | null;
  refusal_reason: "injection" | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function listEgress(
  deps: { inWorkspace: InWorkspace },
  workspaceId: string,
  query: EgressQuery,
): Promise<{ rows: AiEgressRowView[]; next: string | null }> {
  const limit = Math.min(100, Math.max(1, Math.trunc(query.limit ?? 50) || 50));
  if (query.before !== undefined && !UUID.test(query.before)) return { rows: [], next: null };
  const result = await deps.inWorkspace(workspaceId, (client) =>
    client.query<Row>(
      `select id, call_id, task, purpose, autonomy_class, data_classes, provider, endpoint_host, model,
              tier_requested, tier_used, actor_kind, actor_user_id, started_at, finished_at, outcome, error_code,
              input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_micro_usd,
              refusal_reason
       from ai_egress_log
       where ($1::timestamptz is null or started_at >= $1)
         and ($2::timestamptz is null or started_at <= $2)
         and ($3::text is null or task = $3)
         and ($4::uuid is null or (started_at, id) < (select started_at, id from ai_egress_log where id = $4))
       order by started_at desc, id desc
       limit $5`,
      [query.from ?? null, query.to ?? null, query.task ?? null, query.before ?? null, limit + 1],
    ),
  );
  const page = result.rows.slice(0, limit);
  const last = page[page.length - 1];
  const rows = page.map(
    (r): AiEgressRowView => ({
      id: r.id, callId: r.call_id, task: r.task, purpose: r.purpose, autonomyClass: r.autonomy_class,
      dataClasses: r.data_classes, provider: r.provider, endpointHost: r.endpoint_host, model: r.model,
      tierRequested: r.tier_requested, tierUsed: r.tier_used, actorKind: r.actor_kind, actorUserId: r.actor_user_id,
      startedAt: r.started_at.toISOString(), finishedAt: r.finished_at ? r.finished_at.toISOString() : null,
      outcome: r.outcome, errorCode: r.error_code, inputTokens: r.input_tokens, outputTokens: r.output_tokens,
      cacheReadTokens: r.cache_read_tokens, cacheWriteTokens: r.cache_write_tokens,
      costMicroUsd: r.cost_micro_usd === null ? null : Number(r.cost_micro_usd),
      refusalReason: r.refusal_reason,
    }),
  );
  return { rows, next: result.rows.length > limit && last ? last.id : null };
}
