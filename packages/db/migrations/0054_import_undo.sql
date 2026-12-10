-- Import undo (US-1601): undo timestamp on the batch, undo outcome per row, narrow update grants.

alter table import_batches add column undone_at timestamptz;
alter table import_rows add column undo_outcome text check (undo_outcome in ('deleted', 'restored', 'kept', 'record_missing'));

grant update (undone_at) on import_batches to mycrm_app;
grant update (undo_outcome) on import_rows to mycrm_app;
