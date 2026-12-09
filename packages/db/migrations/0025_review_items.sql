-- owner: evidence
create table review_items (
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

create unique index review_items_source_key
  on review_items (workspace_id, record_table, record_id, field, source_type, source_id, task);
create index review_items_workspace_time on review_items (workspace_id, created_at desc, id desc);
create index review_items_record on review_items (workspace_id, record_table, record_id);

alter table review_items enable row level security;
alter table review_items force row level security;

create policy review_items_select on review_items for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy review_items_insert on review_items for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert on review_items to mycrm_app;

create trigger audit_row_change after insert or update or delete on review_items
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
  delete from public.review_items
    where workspace_id = old.workspace_id
      and record_table = tg_table_name
      and record_id = old.id;
  return old;
end;
$$;

revoke all on function public.evidence_delete_for_record() from public;
