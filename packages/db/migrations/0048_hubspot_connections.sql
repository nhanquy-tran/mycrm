-- owner: connections
create table hubspot_connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  hub_id text not null,
  scopes text[] not null,
  token_ciphertext text not null check (token_ciphertext ~ '^v[0-9]+\.'),
  status text not null default 'active' check (status in ('active', 'error')),
  connected_by uuid references users(id) on delete set null,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id)
);

alter table hubspot_connections enable row level security;
alter table hubspot_connections force row level security;

create policy hubspot_connections_select on hubspot_connections for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy hubspot_connections_insert on hubspot_connections for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy hubspot_connections_update on hubspot_connections for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy hubspot_connections_delete on hubspot_connections for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert, delete on hubspot_connections to mycrm_app;
grant update (hub_id, scopes, token_ciphertext, status, updated_at) on hubspot_connections to mycrm_app;

create trigger audit_row_change after insert or update or delete on hubspot_connections
  for each row execute function public.audit_row_change('id', 'workspace_id');
