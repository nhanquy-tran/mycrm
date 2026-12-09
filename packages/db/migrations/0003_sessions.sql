-- owner: workspaces
create table sessions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create index sessions_user_id_idx on sessions (user_id);

alter table sessions enable row level security;
alter table sessions force row level security;

create policy sessions_select on sessions for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

create policy sessions_insert on sessions for insert to mycrm_app
  with check (
    workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    and exists (
      select 1 from public.workspace_members m
      where m.workspace_id = sessions.workspace_id and m.user_id = sessions.user_id
    )
  );

create policy sessions_update on sessions for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert on sessions to mycrm_app;
grant update (revoked_at) on sessions to mycrm_app;

create function public.session_lookup(p_token_hash text)
returns table (session_id uuid, user_id uuid, workspace_id uuid, role text)
language sql stable security definer set search_path = ''
as $$
  select s.id, s.user_id, s.workspace_id, m.role
  from public.sessions s
  join public.workspace_members m on m.workspace_id = s.workspace_id and m.user_id = s.user_id
  where s.token_hash = p_token_hash and s.revoked_at is null and s.expires_at > now()
$$;

revoke execute on function public.session_lookup(text) from public;
grant execute on function public.session_lookup(text) to mycrm_app;
