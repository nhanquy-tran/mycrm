-- Import dry run (US-1601): previewed batches and their rows, kept 24 hours (ADR-0014).

-- owner: import
create table import_batches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  object text not null check (object in ('contacts', 'companies', 'deals')),
  status text not null check (status in ('previewed', 'committed', 'undone')),
  mapping jsonb not null,
  row_count integer not null check (row_count >= 0),
  create_count integer not null check (create_count >= 0),
  update_count integer not null check (update_count >= 0),
  error_count integer not null check (error_count >= 0),
  created_by uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  check (expires_at > created_at),
  unique (id, workspace_id)
);

-- owner: import
create table import_rows (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  batch_id uuid not null,
  row_number integer not null check (row_number > 0),
  action text not null check (action in ('create', 'update', 'error')),
  matched_record_id uuid,
  data jsonb,
  error_code text,
  foreign key (batch_id, workspace_id) references import_batches(id, workspace_id) on delete cascade,
  unique (batch_id, row_number),
  check (action <> 'update' or matched_record_id is not null),
  check (action <> 'error' or error_code is not null)
);

create index import_batches_expiry on import_batches (expires_at);

alter table import_batches enable row level security;
alter table import_batches force row level security;
alter table import_rows enable row level security;
alter table import_rows force row level security;

create policy import_batches_select on import_batches for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy import_batches_insert on import_batches for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy import_batches_delete on import_batches for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy import_rows_select on import_rows for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy import_rows_insert on import_rows for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy import_rows_delete on import_rows for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert, delete on import_batches to mycrm_app;
grant select, insert, delete on import_rows to mycrm_app;

create trigger audit_row_change after insert or update or delete on import_batches
  for each row execute function public.audit_row_change('id', 'workspace_id');
create trigger audit_row_change after insert or update or delete on import_rows
  for each row execute function public.audit_row_change('id', 'workspace_id');

-- owner: import
create function public.import_purge_expired()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  removed integer;
begin
  if not coalesce((select rolsuper or rolbypassrls from pg_catalog.pg_roles where rolname = current_user), false) then
    raise exception 'import_purge_expired: owner must bypass RLS' using errcode = '42501';
  end if;
  delete from public.import_batches where expires_at <= now();
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke execute on function public.import_purge_expired() from public;
grant execute on function public.import_purge_expired() to mycrm_app;
