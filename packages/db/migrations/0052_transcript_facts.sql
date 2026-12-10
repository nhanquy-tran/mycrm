-- US-1701 (a): evidence carries the minute of a transcript quote; deleting a transcript removes its proposal quotes (MTG-37, MTG-45).

alter table field_values add column start_seconds integer check (start_seconds >= 0);

-- owner: decisions
create function public.decisions_remove_transcript_proposal_quotes() returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  if not coalesce((select rolsuper or rolbypassrls from pg_catalog.pg_roles where rolname = current_user), false) then
    raise exception 'decisions_remove_transcript_proposal_quotes: owner must bypass RLS' using errcode = '42501';
  end if;
  update public.proposals
     set status = 'rejected', decided_by = null, decided_at = now(), reject_reason = 'source-removed'
   where workspace_id = old.workspace_id
     and source_type = 'transcript' and source_id = old.id::text and status = 'pending';
  update public.proposals
     set evidence_quote = null, quote_removed_at = now()
   where workspace_id = old.workspace_id
     and source_type = 'transcript' and source_id = old.id::text and evidence_quote is not null;
  return old;
end;
$$;

revoke all on function public.decisions_remove_transcript_proposal_quotes() from public;

-- function owned by decisions; table owned by meetings (meetings gains no write path to proposals)
create trigger decisions_remove_transcript_proposal_quotes after delete on transcripts
  for each row execute function public.decisions_remove_transcript_proposal_quotes();
