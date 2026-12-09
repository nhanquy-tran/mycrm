-- owner: customisation
create table custom_field_definitions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  object text not null check (object in ('contacts', 'companies', 'deals')),
  key text not null check (key ~ '^[a-z][a-z0-9_]{0,39}$'),
  label text not null check (length(btrim(label)) between 1 and 100),
  type text not null check (type in ('text', 'number', 'date', 'choice')),
  choices text[],
  created_at timestamptz not null default clock_timestamp(),
  check (
    (type = 'choice' and choices is not null and cardinality(choices) between 1 and 20)
    or (type <> 'choice' and choices is null)
  ),
  unique (id, workspace_id)
);

create unique index custom_field_definitions_key on custom_field_definitions (workspace_id, object, key);

-- owner: customisation
create table custom_field_values (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  definition_id uuid not null,
  record_id uuid not null,
  value text not null check (length(btrim(value)) > 0),
  updated_by uuid not null references users(id),
  updated_at timestamptz not null default now(),
  foreign key (definition_id, workspace_id) references custom_field_definitions (id, workspace_id) on delete cascade,
  unique (definition_id, record_id)
);

create index custom_field_values_record on custom_field_values (workspace_id, record_id);

create function public.custom_field_definitions_cap() returns trigger
  language plpgsql
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.workspace_id::text || ':' || new.object, 0));
  if (select count(*) from public.custom_field_definitions where workspace_id = new.workspace_id and object = new.object) >= 50 then
    raise exception 'limit_reached' using errcode = 'CF001';
  end if;
  return new;
end;
$$;

create trigger custom_field_definitions_cap before insert on custom_field_definitions
  for each row execute function public.custom_field_definitions_cap();

alter table custom_field_definitions enable row level security;
alter table custom_field_definitions force row level security;
alter table custom_field_values enable row level security;
alter table custom_field_values force row level security;

create policy custom_field_definitions_select on custom_field_definitions for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy custom_field_definitions_insert on custom_field_definitions for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy custom_field_definitions_delete on custom_field_definitions for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

create policy custom_field_values_select on custom_field_values for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy custom_field_values_insert on custom_field_values for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy custom_field_values_update on custom_field_values for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy custom_field_values_delete on custom_field_values for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert, delete on custom_field_definitions to mycrm_app;
grant select, insert, update, delete on custom_field_values to mycrm_app;

create trigger audit_row_change after insert or update or delete on custom_field_definitions
  for each row execute function public.audit_row_change('id', 'workspace_id');
create trigger audit_row_change after insert or update or delete on custom_field_values
  for each row execute function public.audit_row_change('id', 'workspace_id');

create function public.custom_values_delete_for_record() returns trigger
  language plpgsql
as $$
begin
  delete from public.custom_field_values v
    using public.custom_field_definitions d
    where v.definition_id = d.id
      and v.workspace_id = old.workspace_id
      and v.record_id = old.id
      and d.object = tg_table_name;
  return old;
end;
$$;

create trigger custom_values_delete_for_record after delete on contacts
  for each row execute function public.custom_values_delete_for_record();
create trigger custom_values_delete_for_record after delete on companies
  for each row execute function public.custom_values_delete_for_record();
create trigger custom_values_delete_for_record after delete on deals
  for each row execute function public.custom_values_delete_for_record();
