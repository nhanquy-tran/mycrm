-- owner: connections
create table mailbox_connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  provider text not null check (provider in ('google')),
  account_email text not null check (account_email = lower(account_email)),
  scopes text[] not null,
  refresh_token_ciphertext text not null check (refresh_token_ciphertext ~ '^v[0-9]+\.'),
  status text not null default 'active' check (status in ('active', 'error')),
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, user_id, provider)
);

alter table mailbox_connections enable row level security;
alter table mailbox_connections force row level security;

create policy mailbox_connections_select on mailbox_connections for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    and user_id = nullif(current_setting('app.user_id', true), '')::uuid);
create policy mailbox_connections_insert on mailbox_connections for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    and user_id = nullif(current_setting('app.user_id', true), '')::uuid);
create policy mailbox_connections_update on mailbox_connections for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    and user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    and user_id = nullif(current_setting('app.user_id', true), '')::uuid);
create policy mailbox_connections_delete on mailbox_connections for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    and user_id = nullif(current_setting('app.user_id', true), '')::uuid);

grant select, insert, delete on mailbox_connections to mycrm_app;
grant update (scopes, refresh_token_ciphertext, account_email, status, updated_at) on mailbox_connections to mycrm_app;

create trigger audit_row_change after insert or update or delete on mailbox_connections
  for each row execute function public.audit_row_change('id', 'workspace_id');
