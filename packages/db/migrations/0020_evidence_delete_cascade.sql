-- owner: evidence
create function public.evidence_delete_for_record() returns trigger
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
  return old;
end;
$$;

revoke all on function public.evidence_delete_for_record() from public;

-- function owned by evidence; table owned by records (records gains no write path to field_values)
create trigger evidence_delete_for_record after delete on contacts
  for each row execute function public.evidence_delete_for_record();
-- function owned by evidence; table owned by records
create trigger evidence_delete_for_record after delete on companies
  for each row execute function public.evidence_delete_for_record();
-- function owned by evidence; table owned by records
create trigger evidence_delete_for_record after delete on deals
  for each row execute function public.evidence_delete_for_record();
-- function owned by evidence; table owned by records
create trigger evidence_delete_for_record after delete on tasks
  for each row execute function public.evidence_delete_for_record();
-- function owned by evidence; table owned by records
create trigger evidence_delete_for_record after delete on notes
  for each row execute function public.evidence_delete_for_record();
