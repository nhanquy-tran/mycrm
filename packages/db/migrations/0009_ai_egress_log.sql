-- owner: egress
create table ai_egress_log (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  call_id uuid not null unique,
  task text not null,
  purpose text not null,
  autonomy_class text not null,
  data_classes text[] not null check (cardinality(data_classes) > 0 and data_classes <@ array['mail_metadata','mail_body','calendar_event','contact','crm_record','note','transcript','workspace_settings']),
  provider text not null,
  endpoint_host text not null,
  model text not null,
  tier_requested text not null check (tier_requested in ('small','mid','large')),
  tier_used text not null check (tier_used in ('small','mid','large')),
  actor_kind text not null check (actor_kind in ('person','system')),
  actor_user_id uuid references users(id) on delete set null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  outcome text not null default 'started' check (outcome in ('started','ok','provider_error','invalid_output','record_failed')),
  error_code text,
  input_tokens integer,
  output_tokens integer,
  cache_read_tokens integer,
  cache_write_tokens integer,
  cost_micro_usd bigint
);

create index ai_egress_log_ws_time on ai_egress_log (workspace_id, started_at desc, id desc);

alter table ai_egress_log enable row level security;
alter table ai_egress_log force row level security;

create policy ai_egress_log_select on ai_egress_log for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy ai_egress_log_insert on ai_egress_log for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy ai_egress_log_update on ai_egress_log for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert on ai_egress_log to mycrm_app;
grant update (outcome, error_code, finished_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_micro_usd)
  on ai_egress_log to mycrm_app;

create trigger audit_row_change after insert or update or delete on ai_egress_log
  for each row execute function public.audit_row_change('id', 'workspace_id');
