-- owner: evidence
create table field_values (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  record_table text not null check (length(btrim(record_table)) > 0),
  record_id uuid not null,
  field text not null check (length(btrim(field)) > 0),
  value text,
  source_type text not null check (source_type in ('message', 'event', 'transcript', 'note')),
  source_id text not null check (length(btrim(source_id)) > 0),
  quote text not null check (length(btrim(quote)) > 0),
  model text not null check (length(btrim(model)) > 0),
  task text not null check (length(btrim(task)) > 0),
  confidence numeric not null check (confidence >= 0 and confidence <= 1),
  created_at timestamptz not null default now()
);

create index field_values_record_field_time
  on field_values (workspace_id, record_table, record_id, field, created_at desc);

alter table field_values enable row level security;
alter table field_values force row level security;

create policy field_values_select on field_values for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy field_values_insert on field_values for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert on field_values to mycrm_app;

create trigger audit_row_change after insert or update or delete on field_values
  for each row execute function public.audit_row_change('id', 'workspace_id');
