-- Summaries of stored transcripts (US-1701): derived rows, kept and deleted with the transcript.

-- owner: meetings
create table transcript_summaries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  transcript_id uuid not null,
  status text not null check (status in ('claimed', 'done', 'held')),
  reason_code text check (length(reason_code) <= 64),
  attempts integer not null default 0 check (attempts >= 0),
  points jsonb,
  model text check (length(model) <= 128),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint transcript_summaries_transcript_key unique (transcript_id),
  constraint transcript_summaries_transcript_fk foreign key (transcript_id, workspace_id)
    references transcripts(id, workspace_id) on delete cascade
);

create index transcript_summaries_workspace_status_idx on transcript_summaries (workspace_id, status, updated_at);

alter table transcript_summaries enable row level security;
alter table transcript_summaries force row level security;

create policy transcript_summaries_select on transcript_summaries for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy transcript_summaries_insert on transcript_summaries for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy transcript_summaries_update on transcript_summaries for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert, update on transcript_summaries to mycrm_app;

create trigger audit_row_change after insert or update or delete on transcript_summaries
  for each row execute function public.audit_row_change('id', 'workspace_id');

-- owner: meetings
create function public.list_summary_workspaces()
returns setof uuid
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not coalesce((select rolsuper or rolbypassrls from pg_catalog.pg_roles where rolname = current_user), false) then
    raise exception 'list_summary_workspaces: owner must bypass RLS' using errcode = '42501';
  end if;
  return query
  select distinct t.workspace_id
    from public.transcripts t
    left join public.transcript_summaries s on s.transcript_id = t.id
   where s.id is null
      or (s.status = 'held' and s.attempts < 3 and s.reason_code is distinct from 'too_long')
      or (s.status = 'claimed' and s.updated_at < now() - interval '10 minutes')
   order by t.workspace_id;
end;
$$;

revoke execute on function public.list_summary_workspaces() from public;
grant execute on function public.list_summary_workspaces() to mycrm_app;
