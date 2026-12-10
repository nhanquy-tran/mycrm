-- US-1701 (b): the locked read of cited transcript segments for the approval handler (MTG-46, MTG-65).
-- mycrm_app has no update grant on the transcript tables, so it cannot take `for share` itself; this definer function does it.

-- owner: meetings
create function public.meetings_read_cited_segments(p_transcript uuid, p_positions integer[])
returns table ("position" integer, start_seconds double precision, "text" text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  ws uuid := nullif(pg_catalog.current_setting('app.workspace_id', true), '')::uuid;
begin
  if not coalesce((select rolsuper or rolbypassrls from pg_catalog.pg_roles where rolname = current_user), false) then
    raise exception 'meetings_read_cited_segments: owner must bypass RLS' using errcode = '42501';
  end if;
  if ws is null then
    return;
  end if;
  perform 1 from public.transcripts t where t.id = p_transcript and t.workspace_id = ws for share;
  if not found then
    return;
  end if;
  return query
  select s.position, s.start_seconds, s.text
    from public.transcript_segments s
   where s.transcript_id = p_transcript and s.workspace_id = ws and s.position = any(p_positions)
   order by s.position
     for share;
end;
$$;

revoke execute on function public.meetings_read_cited_segments(uuid, integer[]) from public;
grant execute on function public.meetings_read_cited_segments(uuid, integer[]) to mycrm_app;
