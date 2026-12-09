-- owner: entity-resolution
create table entity_identities (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  kind text not null check (kind in ('email', 'domain')),
  value text not null check (value = lower(btrim(value)) and length(value) > 0),
  contact_id uuid,
  company_id uuid,
  created_at timestamptz not null default now(),
  check ((kind = 'email') = (contact_id is not null) and (kind = 'domain') = (company_id is not null)),
  unique (workspace_id, kind, value),
  foreign key (contact_id, workspace_id) references contacts(id, workspace_id) on delete cascade,
  foreign key (company_id, workspace_id) references companies(id, workspace_id) on delete cascade
);

alter table entity_identities enable row level security;
alter table entity_identities force row level security;

create policy entity_identities_select on entity_identities for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy entity_identities_insert on entity_identities for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy entity_identities_update on entity_identities for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy entity_identities_delete on entity_identities for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert, update, delete on entity_identities to mycrm_app;

create trigger audit_row_change after insert or update or delete on entity_identities
  for each row execute function public.audit_row_change('id', 'workspace_id');
