-- Read-only HubSpot sync (US-1602): cursor per object type and the HubSpot id to record links.

-- owner: import
create table hubspot_sync_state (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  object_type text not null check (object_type in ('contacts', 'companies', 'deals')),
  cursor_modified timestamptz,
  cursor_id text,
  caught_up boolean not null default false,
  archived_after text,
  skipped integer not null default 0,
  last_error text,
  last_synced_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (workspace_id, object_type)
);

-- owner: import
create table hubspot_links (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  object_type text not null check (object_type in ('contacts', 'companies', 'deals')),
  hubspot_id text not null check (length(hubspot_id) between 1 and 64),
  record_id uuid not null,
  archived_at timestamptz,
  record_deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, object_type, hubspot_id)
);
create index hubspot_links_record_idx on hubspot_links (workspace_id, object_type, record_id);

alter table hubspot_sync_state enable row level security;
alter table hubspot_sync_state force row level security;
alter table hubspot_links enable row level security;
alter table hubspot_links force row level security;

create policy hubspot_sync_state_select on hubspot_sync_state for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy hubspot_sync_state_insert on hubspot_sync_state for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy hubspot_sync_state_update on hubspot_sync_state for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

create policy hubspot_links_select on hubspot_links for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy hubspot_links_insert on hubspot_links for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy hubspot_links_update on hubspot_links for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert on hubspot_sync_state to mycrm_app;
grant update (cursor_modified, cursor_id, caught_up, archived_after, skipped, last_error, last_synced_at, updated_at) on hubspot_sync_state to mycrm_app;
grant select, insert on hubspot_links to mycrm_app;
grant update (record_id, archived_at, record_deleted_at, updated_at) on hubspot_links to mycrm_app;

create trigger audit_row_change after insert or update or delete on hubspot_sync_state
  for each row execute function public.audit_row_change('id', 'workspace_id');
create trigger audit_row_change after insert or update or delete on hubspot_links
  for each row execute function public.audit_row_change('id', 'workspace_id');

-- owner: connections
create function public.list_hubspot_sync_workspaces()
returns setof uuid
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not coalesce((select rolsuper or rolbypassrls from pg_catalog.pg_roles where rolname = current_user), false) then
    raise exception 'list_hubspot_sync_workspaces: owner must bypass RLS' using errcode = '42501';
  end if;
  return query select workspace_id from public.hubspot_connections where status = 'active' order by workspace_id;
end;
$$;

revoke execute on function public.list_hubspot_sync_workspaces() from public;
grant execute on function public.list_hubspot_sync_workspaces() to mycrm_app;
