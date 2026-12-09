-- owner: capture
create table capture_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  source_id text not null,
  sender text not null,
  subject text,
  snippet text,
  status text not null default 'held' check (status in ('held', 'released')),
  sender_verdict text check (sender_verdict in ('allow', 'hold')),
  thread_verdict text check (thread_verdict in ('allow', 'hold')),
  held_reason text,
  received_at timestamptz not null default now(),
  released_at timestamptz,
  unique (workspace_id, source_id)
);

create index capture_items_held on capture_items (workspace_id, received_at) where status = 'held';

alter table capture_items enable row level security;
alter table capture_items force row level security;

create policy capture_items_select on capture_items for select to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy capture_items_insert on capture_items for insert to mycrm_app
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy capture_items_update on capture_items for update to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert on capture_items to mycrm_app;
grant update (status, sender_verdict, thread_verdict, held_reason, released_at) on capture_items to mycrm_app;

create trigger audit_row_change after insert or update or delete on capture_items
  for each row execute function public.audit_row_change('id', 'workspace_id');
