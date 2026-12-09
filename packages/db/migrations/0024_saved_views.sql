-- owner: records
create table saved_views (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  entity text not null check (entity in ('contacts', 'companies', 'deals')),
  name text not null check (length(btrim(name)) between 1 and 80),
  filters jsonb not null default '{}' check (jsonb_typeof(filters) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index saved_views_user_entity_name_key
  on saved_views (workspace_id, user_id, entity, lower(btrim(name)));

alter table saved_views enable row level security;
alter table saved_views force row level security;

create policy saved_views_select on saved_views for select to mycrm_app
  using (
    workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    and user_id = nullif(current_setting('app.actor_id', true), '')::uuid
  );
create policy saved_views_insert on saved_views for insert to mycrm_app
  with check (
    workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    and user_id = nullif(current_setting('app.actor_id', true), '')::uuid
  );
create policy saved_views_update on saved_views for update to mycrm_app
  using (
    workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    and user_id = nullif(current_setting('app.actor_id', true), '')::uuid
  )
  with check (
    workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    and user_id = nullif(current_setting('app.actor_id', true), '')::uuid
  );
create policy saved_views_delete on saved_views for delete to mycrm_app
  using (
    workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    and user_id = nullif(current_setting('app.actor_id', true), '')::uuid
  );

grant select, insert, update, delete on saved_views to mycrm_app;

create trigger audit_row_change after insert or update or delete on saved_views
  for each row execute function public.audit_row_change('id', 'workspace_id');
