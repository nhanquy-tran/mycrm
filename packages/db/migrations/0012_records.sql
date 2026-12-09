-- owner: records
create table companies (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  domain text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint companies_id_workspace_key unique (id, workspace_id)
);
create unique index companies_workspace_name_key on companies (workspace_id, lower(name));

-- owner: records
create table contacts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  company_id uuid,
  first_name text not null check (length(btrim(first_name)) > 0),
  last_name text,
  email text,
  phone text,
  title text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint contacts_company_workspace_fk foreign key (company_id, workspace_id)
    references companies(id, workspace_id) on delete set null (company_id)
);

alter table companies enable row level security;
alter table companies force row level security;
alter table contacts enable row level security;
alter table contacts force row level security;

create policy companies_select on companies for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy companies_insert on companies for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy companies_update on companies for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy companies_delete on companies for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

create policy contacts_select on contacts for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy contacts_insert on contacts for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy contacts_update on contacts for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy contacts_delete on contacts for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert, update, delete on companies to mycrm_app;
grant select, insert, update, delete on contacts to mycrm_app;

create trigger audit_row_change after insert or update or delete on companies
  for each row execute function public.audit_row_change('id', 'workspace_id');
create trigger audit_row_change after insert or update or delete on contacts
  for each row execute function public.audit_row_change('id', 'workspace_id');
