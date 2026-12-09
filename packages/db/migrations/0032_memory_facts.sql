-- owner: memory
create table facts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  subject_type text not null check (subject_type in ('contacts', 'companies', 'deals')),
  subject_id uuid not null,
  predicate text not null check (length(btrim(predicate)) > 0 and predicate = lower(btrim(predicate))),
  object text not null check (length(btrim(object)) > 0),
  valid_from timestamptz not null,
  valid_to timestamptz,
  recorded_at timestamptz not null default now(),
  retired_at timestamptz,
  source text not null check (source in ('person', 'ai')),
  evidence_id uuid,
  actor_id uuid,
  check (valid_to is null or valid_to >= valid_from),
  check ((valid_to is null) = (retired_at is null)),
  check (source = 'person' or evidence_id is not null)
);

create unique index facts_one_active
  on facts (workspace_id, subject_type, subject_id, predicate)
  where retired_at is null;

create index facts_subject_time on facts (workspace_id, subject_type, subject_id, valid_from);

alter table facts enable row level security;
alter table facts force row level security;

create policy facts_select on facts for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy facts_insert on facts for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy facts_update on facts for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert on facts to mycrm_app;
grant update (valid_to, retired_at) on facts to mycrm_app;

create trigger audit_row_change after insert or update or delete on facts
  for each row execute function public.audit_row_change('id', 'workspace_id');

create function public.memory_delete_for_subject() returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  if not coalesce((select rolsuper or rolbypassrls from pg_catalog.pg_roles where rolname = current_user), false) then
    raise exception 'memory_delete_for_subject: owner must bypass RLS' using errcode = '42501';
  end if;
  delete from public.facts
    where workspace_id = old.workspace_id
      and subject_type = tg_table_name
      and subject_id = old.id;
  return old;
end;
$$;

revoke all on function public.memory_delete_for_subject() from public;

-- function owned by memory; table owned by records (records gains no write path to facts)
create trigger memory_delete_for_subject after delete on contacts
  for each row execute function public.memory_delete_for_subject();
-- function owned by memory; table owned by records
create trigger memory_delete_for_subject after delete on companies
  for each row execute function public.memory_delete_for_subject();
-- function owned by memory; table owned by records
create trigger memory_delete_for_subject after delete on deals
  for each row execute function public.memory_delete_for_subject();
