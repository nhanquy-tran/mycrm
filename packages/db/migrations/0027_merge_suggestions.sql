-- owner: entity-resolution
create table merge_suggestions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  contact_a uuid not null,
  contact_b uuid not null,
  score integer not null check (score between 1 and 100),
  reason text not null check (reason in ('same_email', 'same_name_same_company', 'same_name_same_domain', 'same_phone')),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  check (contact_a < contact_b),
  unique (workspace_id, contact_a, contact_b),
  foreign key (contact_a, workspace_id) references contacts(id, workspace_id) on delete cascade,
  foreign key (contact_b, workspace_id) references contacts(id, workspace_id) on delete cascade
);

create index merge_suggestions_status_idx on merge_suggestions (workspace_id, status, created_at desc, id desc);

alter table merge_suggestions enable row level security;
alter table merge_suggestions force row level security;

create policy merge_suggestions_select on merge_suggestions for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy merge_suggestions_insert on merge_suggestions for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy merge_suggestions_update on merge_suggestions for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy merge_suggestions_delete on merge_suggestions for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert, update, delete on merge_suggestions to mycrm_app;

create trigger audit_row_change after insert or update or delete on merge_suggestions
  for each row execute function public.audit_row_change('id', 'workspace_id');
