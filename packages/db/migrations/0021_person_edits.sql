-- owner: evidence
create table person_edits (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  record_table text not null check (length(btrim(record_table)) > 0),
  record_id uuid not null,
  field text not null check (length(btrim(field)) > 0),
  value text,
  edited_by uuid references users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp()
);

create index person_edits_record_field_time
  on person_edits (workspace_id, record_table, record_id, field, created_at desc, id desc);

alter table person_edits enable row level security;
alter table person_edits force row level security;

create policy person_edits_select on person_edits for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy person_edits_insert on person_edits for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert on person_edits to mycrm_app;

create trigger audit_row_change after insert or update or delete on person_edits
  for each row execute function public.audit_row_change('id', 'workspace_id');

create or replace function public.evidence_delete_for_record() returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  if not coalesce((select rolsuper or rolbypassrls from pg_catalog.pg_roles where rolname = current_user), false) then
    raise exception 'evidence_delete_for_record: owner must bypass RLS' using errcode = '42501';
  end if;
  delete from public.field_values
    where workspace_id = old.workspace_id
      and record_table = tg_table_name
      and record_id = old.id;
  delete from public.person_edits
    where workspace_id = old.workspace_id
      and record_table = tg_table_name
      and record_id = old.id;
  return old;
end;
$$;

revoke all on function public.evidence_delete_for_record() from public;
