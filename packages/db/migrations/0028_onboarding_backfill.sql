-- owner: onboarding
create table onboarding_backfills (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  connection_id uuid not null unique references mailbox_connections(id) on delete cascade,
  account_email text not null check (account_email = lower(account_email)),
  window_start timestamptz not null,
  status text not null default 'running' check (status in ('running', 'done')),
  page_token text,
  processed int not null default 0 check (processed >= 0),
  total_estimate int check (total_estimate >= 0),
  generation int not null default 0,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);

alter table onboarding_backfills enable row level security;
alter table onboarding_backfills force row level security;

create policy onboarding_backfills_select on onboarding_backfills for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    and user_id = nullif(current_setting('app.user_id', true), '')::uuid);
create policy onboarding_backfills_insert on onboarding_backfills for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    and user_id = nullif(current_setting('app.user_id', true), '')::uuid);
create policy onboarding_backfills_update on onboarding_backfills for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    and user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    and user_id = nullif(current_setting('app.user_id', true), '')::uuid);

grant select on onboarding_backfills to mycrm_app;
grant insert (workspace_id, user_id, connection_id, account_email, window_start) on onboarding_backfills to mycrm_app;
grant update (account_email, window_start, status, page_token, processed, total_estimate, generation, started_at, updated_at, finished_at)
  on onboarding_backfills to mycrm_app;

create trigger audit_row_change after insert or update or delete on onboarding_backfills
  for each row execute function public.audit_row_change('id', 'workspace_id');
