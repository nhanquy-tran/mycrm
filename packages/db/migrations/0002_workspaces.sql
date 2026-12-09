do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'mycrm_app') then
    create role mycrm_app nologin;
  end if;
end
$$;

grant mycrm_app to current_user;

-- factory: no-tenant the tenant table itself; its id is the tenant
-- owner: workspaces
create table workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 100),
  created_at timestamptz not null default now()
);

-- factory: no-tenant a user can belong to several workspaces; visibility goes through workspace_members
-- owner: workspaces
create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  display_name text,
  created_at timestamptz not null default now()
);

-- owner: workspaces
create table workspace_members (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role text not null check (role in ('admin', 'member', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

alter table workspaces enable row level security;
alter table workspaces force row level security;
alter table users enable row level security;
alter table users force row level security;
alter table workspace_members enable row level security;
alter table workspace_members force row level security;

create policy workspaces_select on workspaces for select to mycrm_app
  using (id = nullif(current_setting('app.workspace_id', true), '')::uuid);

create policy workspace_members_select on workspace_members for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

create policy users_select on users for select to mycrm_app
  using (exists (
    select 1 from public.workspace_members m
    where m.user_id = users.id
      and m.workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
  ));

grant usage on schema public to mycrm_app;
grant select on workspaces, users, workspace_members to mycrm_app;
