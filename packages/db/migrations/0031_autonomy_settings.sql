-- owner: decisions
create table autonomy_settings (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  action_class text not null check (action_class in ('read', 'internal_write', 'record_create', 'merge', 'stage_move', 'external_send', 'delete', 'settings')),
  level text not null check (level in ('suggest', 'do_and_tell', 'do_silently', 'off')),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, action_class),
  check (action_class <> 'external_send' or level in ('suggest', 'off'))
);

alter table autonomy_settings enable row level security;
alter table autonomy_settings force row level security;

create policy autonomy_settings_select on autonomy_settings for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy autonomy_settings_insert on autonomy_settings for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy autonomy_settings_update on autonomy_settings for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy autonomy_settings_delete on autonomy_settings for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert, update, delete on autonomy_settings to mycrm_app;

create trigger audit_row_change after insert or update or delete on autonomy_settings
  for each row execute function public.audit_row_change('action_class', 'workspace_id');
