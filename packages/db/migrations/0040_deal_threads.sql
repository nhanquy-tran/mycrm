-- owner: records
create table deal_threads (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  source_id text not null,
  state text not null check (state in ('claimed', 'proposed', 'none', 'failed')),
  attempts integer not null default 0 check (attempts between 0 and 3),
  last_error text check (length(last_error) <= 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint deal_threads_source_key unique (workspace_id, source_id),
  constraint deal_threads_capture_fk foreign key (workspace_id, source_id)
    references capture_items(workspace_id, source_id) on delete cascade
);

alter table deal_threads enable row level security;
alter table deal_threads force row level security;

create policy deal_threads_select on deal_threads for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy deal_threads_insert on deal_threads for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy deal_threads_update on deal_threads for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert, update on deal_threads to mycrm_app;

create trigger audit_row_change after insert or update or delete on deal_threads
  for each row execute function public.audit_row_change('id', 'workspace_id');
