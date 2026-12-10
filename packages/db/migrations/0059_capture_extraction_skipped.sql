-- Mail whose extraction the AI budget refused waits as extraction_skipped; mail older than 30 days becomes expired.
alter table capture_items drop constraint capture_items_resolve_state_check;
alter table capture_items
  add constraint capture_items_resolve_state_check
  check (resolve_state in ('pending', 'resolved', 'failed', 'extraction_skipped', 'expired'));

create index capture_items_extraction_skipped_idx
  on capture_items (workspace_id, received_at, id)
  where resolve_state = 'extraction_skipped';
