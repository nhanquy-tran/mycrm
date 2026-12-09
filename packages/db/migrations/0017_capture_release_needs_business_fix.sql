alter table capture_items drop constraint if exists capture_items_release_needs_business;
alter table capture_items
  add constraint capture_items_release_needs_business
    check (status <> 'released' or kind is not distinct from 'business');
