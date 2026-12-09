create policy capture_sync_state_delete on capture_sync_state for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy capture_calendar_events_delete on capture_calendar_events for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
create policy capture_items_delete on capture_items for delete to mycrm_app
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid and status = 'held');

grant delete on capture_sync_state to mycrm_app;
grant delete on capture_calendar_events to mycrm_app;
grant delete on capture_items to mycrm_app;

-- owner: connections
create function public.mailbox_email_in_use(p_workspace uuid, p_email text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.mailbox_connections
    where workspace_id = p_workspace and account_email = p_email and provider = 'google'
      and p_workspace = nullif(current_setting('app.workspace_id', true), '')::uuid
  )
$$;

revoke execute on function public.mailbox_email_in_use(uuid, text) from public;
grant execute on function public.mailbox_email_in_use(uuid, text) to mycrm_app;
