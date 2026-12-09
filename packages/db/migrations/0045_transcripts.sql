-- owner: meetings
create table transcripts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  uploaded_by uuid references users(id) on delete set null,
  title text not null check (length(title) between 1 and 200),
  format text not null check (format in ('vtt', 'fireflies', 'granola')),
  skipped_count integer not null default 0 check (skipped_count >= 0),
  calendar_event_id uuid references capture_calendar_events(id) on delete cascade,
  deal_id uuid,
  created_at timestamptz not null default now(),
  constraint transcripts_id_workspace_key unique (id, workspace_id),
  constraint transcripts_deal_fk foreign key (deal_id, workspace_id)
    references deals(id, workspace_id) on delete set null (deal_id)
);

create index transcripts_workspace_created_idx on transcripts (workspace_id, created_at desc, id desc);
create index transcripts_calendar_event_idx on transcripts (calendar_event_id);

-- owner: meetings
create table transcript_segments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  transcript_id uuid not null,
  position integer not null check (position >= 0),
  speaker text not null,
  start_seconds double precision not null check (start_seconds >= 0),
  text text not null,
  unique (transcript_id, position),
  constraint transcript_segments_transcript_fk foreign key (transcript_id, workspace_id)
    references transcripts(id, workspace_id) on delete cascade
);

alter table transcripts enable row level security;
alter table transcripts force row level security;
alter table transcript_segments enable row level security;
alter table transcript_segments force row level security;

create policy transcripts_select on transcripts for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy transcripts_insert on transcripts for insert to mycrm_app
  with check (
    workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    and uploaded_by is not distinct from nullif(current_setting('app.user_id', true), '')::uuid
    and (
      calendar_event_id is null
      or exists (
        select 1 from capture_calendar_events e
        where e.id = transcripts.calendar_event_id
          and e.workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
      )
    )
  );
create policy transcripts_delete on transcripts for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

create policy transcript_segments_select on transcript_segments for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy transcript_segments_insert on transcript_segments for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert, delete on transcripts to mycrm_app;
grant select, insert on transcript_segments to mycrm_app;

create trigger audit_row_change after insert or update or delete on transcripts
  for each row execute function public.audit_row_change('id', 'workspace_id');
create trigger audit_row_change after insert or update or delete on transcript_segments
  for each row execute function public.audit_row_change('id', 'workspace_id');

-- owner: evidence
create function public.evidence_delete_for_source() returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  if not coalesce((select rolsuper or rolbypassrls from pg_catalog.pg_roles where rolname = current_user), false) then
    raise exception 'evidence_delete_for_source: owner must bypass RLS' using errcode = '42501';
  end if;
  delete from public.field_values
    where workspace_id = old.workspace_id and source_type = 'transcript' and source_id = old.id::text;
  delete from public.review_items
    where workspace_id = old.workspace_id and source_type = 'transcript' and source_id = old.id::text;
  return old;
end;
$$;

revoke all on function public.evidence_delete_for_source() from public;

-- function owned by evidence; table owned by meetings (meetings gains no write path to the evidence tables)
create trigger evidence_delete_for_source after delete on transcripts
  for each row execute function public.evidence_delete_for_source();
