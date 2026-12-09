-- owner: capture
alter table capture_items
  add column kind text check (kind in ('personal', 'internal', 'business')),
  add constraint capture_items_release_needs_business
    check (status <> 'released' or kind is not distinct from 'business');

create index capture_items_unclassified_held_idx
  on capture_items (workspace_id, received_at)
  where status = 'held' and kind is null;

grant update (kind) on capture_items to mycrm_app;
