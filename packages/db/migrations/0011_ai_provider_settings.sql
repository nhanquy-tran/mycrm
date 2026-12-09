-- owner: providers
create table ai_provider_settings (
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  kind text not null check (kind in ('anthropic', 'openai-compatible', 'ollama')),
  base_url text check (base_url is null or base_url ~ '^https?://'),
  model_small text, model_mid text, model_large text,
  api_key_ciphertext text,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  check (kind = 'anthropic' or (base_url is not null and model_small is not null and model_mid is not null and model_large is not null)),
  check (kind = 'ollama' or api_key_ciphertext is not null)
);

alter table ai_provider_settings enable row level security;
alter table ai_provider_settings force row level security;

create policy ai_provider_settings_select on ai_provider_settings for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy ai_provider_settings_insert on ai_provider_settings for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy ai_provider_settings_update on ai_provider_settings for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy ai_provider_settings_delete on ai_provider_settings for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert, update, delete on ai_provider_settings to mycrm_app;

create trigger audit_row_change after insert or update or delete on ai_provider_settings
  for each row execute function public.audit_row_change('workspace_id', 'workspace_id');
