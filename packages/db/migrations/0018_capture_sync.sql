-- owner: capture
create table capture_sync_state (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  account_email text not null check (account_email = lower(account_email)),
  channel text not null check (channel in ('gmail', 'calendar')),
  cursor text,
  updated_at timestamptz not null default now(),
  unique (workspace_id, account_email, channel)
);

-- owner: capture
create table capture_calendar_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  account_email text not null check (account_email = lower(account_email)),
  source_id text not null,
  status text not null check (status in ('confirmed', 'cancelled')),
  summary text,
  all_day boolean not null default false,
  starts_at timestamptz,
  ends_at timestamptz,
  synced_at timestamptz not null default now(),
  unique (workspace_id, account_email, source_id),
  check (status = 'cancelled' or (starts_at is not null and ends_at is not null))
);

alter table capture_sync_state enable row level security;
alter table capture_sync_state force row level security;
alter table capture_calendar_events enable row level security;
alter table capture_calendar_events force row level security;

create policy capture_sync_state_select on capture_sync_state for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy capture_sync_state_insert on capture_sync_state for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy capture_sync_state_update on capture_sync_state for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

create policy capture_calendar_events_select on capture_calendar_events for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy capture_calendar_events_insert on capture_calendar_events for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy capture_calendar_events_update on capture_calendar_events for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert on capture_sync_state to mycrm_app;
grant update (cursor, updated_at) on capture_sync_state to mycrm_app;
grant select, insert on capture_calendar_events to mycrm_app;
grant update (status, summary, all_day, starts_at, ends_at, synced_at) on capture_calendar_events to mycrm_app;

create trigger audit_row_change after insert or update or delete on capture_sync_state
  for each row execute function public.audit_row_change('id', 'workspace_id');
create trigger audit_row_change after insert or update or delete on capture_calendar_events
  for each row execute function public.audit_row_change('id', 'workspace_id');

-- owner: connections
create function public.list_sync_targets()
returns table (workspace_id uuid, user_id uuid, account_email text)
language sql stable security definer set search_path = ''
as $$
  select c.workspace_id, c.user_id, c.account_email
  from public.mailbox_connections c
  join public.workspace_members m on m.workspace_id = c.workspace_id and m.user_id = c.user_id
  where c.provider = 'google' and c.status = 'active'
  order by c.workspace_id, c.user_id
$$;

revoke execute on function public.list_sync_targets() from public;
grant execute on function public.list_sync_targets() to mycrm_app;
