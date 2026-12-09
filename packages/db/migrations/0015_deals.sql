alter table contacts add constraint contacts_id_workspace_key unique (id, workspace_id);

-- owner: records
create table pipeline_stages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pipeline_stages_id_workspace_key unique (id, workspace_id)
);
create unique index pipeline_stages_workspace_name_key on pipeline_stages (workspace_id, lower(name));

-- owner: records
create table deals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  stage_id uuid,
  company_id uuid,
  contact_id uuid,
  amount numeric(14,2) check (amount >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint deals_id_workspace_key unique (id, workspace_id),
  constraint deals_stage_workspace_fk foreign key (stage_id, workspace_id)
    references pipeline_stages(id, workspace_id) on delete set null (stage_id),
  constraint deals_company_workspace_fk foreign key (company_id, workspace_id)
    references companies(id, workspace_id) on delete set null (company_id),
  constraint deals_contact_workspace_fk foreign key (contact_id, workspace_id)
    references contacts(id, workspace_id) on delete set null (contact_id)
);

-- owner: records
create table tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  title text not null check (length(btrim(title)) > 0),
  deal_id uuid,
  contact_id uuid,
  company_id uuid,
  due_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tasks_id_workspace_key unique (id, workspace_id),
  constraint tasks_exactly_one_link check (num_nonnulls(deal_id, contact_id, company_id) = 1),
  constraint tasks_deal_workspace_fk foreign key (deal_id, workspace_id)
    references deals(id, workspace_id) on delete cascade,
  constraint tasks_contact_workspace_fk foreign key (contact_id, workspace_id)
    references contacts(id, workspace_id) on delete cascade,
  constraint tasks_company_workspace_fk foreign key (company_id, workspace_id)
    references companies(id, workspace_id) on delete cascade
);

-- owner: records
create table notes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  body text not null check (length(btrim(body)) > 0),
  deal_id uuid,
  contact_id uuid,
  company_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notes_id_workspace_key unique (id, workspace_id),
  constraint notes_exactly_one_link check (num_nonnulls(deal_id, contact_id, company_id) = 1),
  constraint notes_deal_workspace_fk foreign key (deal_id, workspace_id)
    references deals(id, workspace_id) on delete cascade,
  constraint notes_contact_workspace_fk foreign key (contact_id, workspace_id)
    references contacts(id, workspace_id) on delete cascade,
  constraint notes_company_workspace_fk foreign key (company_id, workspace_id)
    references companies(id, workspace_id) on delete cascade
);

alter table pipeline_stages enable row level security;
alter table pipeline_stages force row level security;
alter table deals enable row level security;
alter table deals force row level security;
alter table tasks enable row level security;
alter table tasks force row level security;
alter table notes enable row level security;
alter table notes force row level security;

create policy pipeline_stages_select on pipeline_stages for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy pipeline_stages_insert on pipeline_stages for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy pipeline_stages_update on pipeline_stages for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy pipeline_stages_delete on pipeline_stages for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

create policy deals_select on deals for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy deals_insert on deals for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy deals_update on deals for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy deals_delete on deals for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

create policy tasks_select on tasks for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy tasks_insert on tasks for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy tasks_update on tasks for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy tasks_delete on tasks for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

create policy notes_select on notes for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy notes_insert on notes for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy notes_update on notes for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy notes_delete on notes for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert, update, delete on pipeline_stages to mycrm_app;
grant select, insert, update, delete on deals to mycrm_app;
grant select, insert, update, delete on tasks to mycrm_app;
grant select, insert, update, delete on notes to mycrm_app;

create trigger audit_row_change after insert or update or delete on pipeline_stages
  for each row execute function public.audit_row_change('id', 'workspace_id');
create trigger audit_row_change after insert or update or delete on deals
  for each row execute function public.audit_row_change('id', 'workspace_id');
create trigger audit_row_change after insert or update or delete on tasks
  for each row execute function public.audit_row_change('id', 'workspace_id');
create trigger audit_row_change after insert or update or delete on notes
  for each row execute function public.audit_row_change('id', 'workspace_id');
