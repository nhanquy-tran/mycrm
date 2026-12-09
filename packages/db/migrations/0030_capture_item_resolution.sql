-- owner: capture
alter table capture_items
  add column resolve_state text not null default 'pending' check (resolve_state in ('pending', 'resolved', 'failed')),
  add column resolve_error text check (length(resolve_error) <= 64),
  add column resolve_claimed_at timestamptz;

create index capture_items_resolve_pending_idx
  on capture_items (workspace_id, resolve_claimed_at nulls first, received_at, id)
  where status = 'released' and resolve_state = 'pending';

grant update (resolve_state, resolve_error, resolve_claimed_at) on capture_items to mycrm_app;
