-- owner: capture
create table capture_exclusions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  kind text not null check (kind in ('domain', 'address', 'label')),
  value text not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, kind, value)
);

alter table capture_exclusions enable row level security;
alter table capture_exclusions force row level security;

create policy capture_exclusions_select on capture_exclusions for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy capture_exclusions_insert on capture_exclusions for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy capture_exclusions_delete on capture_exclusions for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert, delete on capture_exclusions to mycrm_app;

create trigger audit_row_change after insert or update or delete on capture_exclusions
  for each row execute function public.audit_row_change('id', 'workspace_id');
