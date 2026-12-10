-- Import apply (US-1601): batch apply state, per-row undo data, narrow update grants; an applied batch is kept 30 days (ADR-0015).

do $$
declare
  check_name text;
begin
  select c.conname into check_name
    from pg_catalog.pg_constraint c
   where c.conrelid = 'public.import_batches'::regclass
     and c.contype = 'c'
     and pg_catalog.pg_get_constraintdef(c.oid) like '%status%previewed%';
  if check_name is null then
    raise exception 'import_batches status check not found';
  end if;
  execute format('alter table public.import_batches drop constraint %I', check_name);
end
$$;

alter table import_batches
  add constraint import_batches_status_check check (status in ('previewed', 'applying', 'committed', 'partial', 'undone'));
alter table import_batches add column applied_at timestamptz;

alter table import_rows add column applied_at timestamptz;
alter table import_rows add column result_record_id uuid;
alter table import_rows add column previous_values jsonb;
alter table import_rows add column written_fields jsonb;
alter table import_rows add column apply_error text check (apply_error in ('record_missing', 'email_taken', 'write_failed'));

create policy import_batches_update on import_batches for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy import_rows_update on import_rows for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant update (status, applied_at, expires_at) on import_batches to mycrm_app;
grant update (applied_at, result_record_id, previous_values, written_fields, apply_error) on import_rows to mycrm_app;
