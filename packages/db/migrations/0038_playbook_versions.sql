-- owner: memory
create table playbook_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  section text not null check (section in ('audience', 'approach', 'stages')),
  version int not null check (version >= 1),
  body text not null check (body = btrim(body) and char_length(body) between 1 and 2000),
  source text not null check (source in ('person', 'seed')),
  actor_id uuid,
  created_at timestamptz not null default now(),
  unique (workspace_id, section, version)
);

alter table playbook_versions enable row level security;
alter table playbook_versions force row level security;

create policy playbook_versions_select on playbook_versions for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy playbook_versions_insert on playbook_versions for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert on playbook_versions to mycrm_app;

create trigger audit_row_change after insert or update or delete on playbook_versions
  for each row execute function public.audit_row_change('id', 'workspace_id');
