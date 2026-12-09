-- owner: records
create table stage_checks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  source_id text not null,
  deal_id uuid not null,
  outcome text not null check (outcome in ('claimed', 'proposed', 'none', 'failed')),
  error_code text check (error_code is null or char_length(error_code) <= 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint stage_checks_pair_key unique (workspace_id, source_id, deal_id),
  constraint stage_checks_capture_fk foreign key (workspace_id, source_id)
    references capture_items(workspace_id, source_id) on delete cascade,
  constraint stage_checks_deal_fk foreign key (deal_id, workspace_id)
    references deals(id, workspace_id) on delete cascade
);

alter table stage_checks enable row level security;
alter table stage_checks force row level security;

create policy stage_checks_select on stage_checks for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy stage_checks_insert on stage_checks for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy stage_checks_update on stage_checks for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert, update on stage_checks to mycrm_app;

create trigger audit_row_change after insert or update or delete on stage_checks
  for each row execute function public.audit_row_change('id', 'workspace_id');
